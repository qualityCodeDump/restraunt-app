import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { PendingOrderWritePayload } from './checkout';
import { db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import {
  filterPublicMenuItems,
  type CategoryInputDraft,
  type NormalizedMenuItemWrite,
} from './menuManagement';
import {
  COLLECTION_PATHS,
  OrderStatus,
  OrderType,
  PaymentStatus,
  RestaurantStatus,
  type CategoryDoc,
  type DeliveryAddress,
  type MenuItemAddon,
  type MenuItemDoc,
  type MenuItemSize,
  type OpeningHoursMap,
  type OrderDoc,
  type OrderItemSnapshot,
  type OrderStatusHistoryEntry,
  type PublicMenuPayload,
  type RestaurantBranding,
  type RestaurantDoc,
  type RestaurantLocation,
  type TenantCustomerDoc,
  type UserProfileDoc,
} from './models';

import {
  MAX_CANCEL_REASON_LENGTH,
  ORDER_HISTORY_PAGE_SIZE,
  sanitizeCancelReason,
  toMillisSafe,
} from './orderStatus';
import {
  RESTAURANT_ACTIVE_LIMIT,
  RESTAURANT_HISTORY_PAGE_SIZE,
  evaluateRestaurantTransition,
  sanitizeStaffReason,
  type RestaurantHistoryFilter,
} from './restaurantOrders';
import {
  EXTEND_DEADLINE_MS,
  MAX_ORDER_ITEMS_CAP,
  buildOriginalSnapshotFields,
  canExtendOrderDeadline,
  canModifyOrderItems,
  computeExtendedExpiresAtMs,
  getExtensionReason,
  normalizeOrderItemSnapshot,
  recomputeOrderTotals,
  sanitizeUnavailableReason,
} from './orderUnavailable';

// Bounded query limits per docs/rules.md §1.6 (no unbounded collection scans)
export const QUERY_LIMITS = {
  RESTAURANT_BY_SLUG: 1,
  CATEGORIES_PUBLIC: 50,
  MENU_ITEMS_PUBLIC: 100,
  ORDER_HISTORY_PAGE: ORDER_HISTORY_PAGE_SIZE,
  LATEST_ORDER: 1,
  RESTAURANT_ACTIVE_ORDERS: RESTAURANT_ACTIVE_LIMIT,
  RESTAURANT_HISTORY_PAGE: RESTAURANT_HISTORY_PAGE_SIZE,
} as const;

function mapRestaurantDoc(snap: DocumentSnapshot<DocumentData>): RestaurantDoc {
  const data = snap.data() ?? {};
  const statusRaw = String(data.status ?? RestaurantStatus.SETUP);
  const status = Object.values(RestaurantStatus).includes(statusRaw as RestaurantStatus)
    ? (statusRaw as RestaurantStatus)
    : RestaurantStatus.SETUP;

  return {
    id: snap.id,
    name: String(data.name ?? ''),
    slug: String(data.slug ?? ''),
    phone: String(data.phone ?? ''),
    fssaiNumber: String(data.fssaiNumber ?? ''),
    branding: (data.branding ?? {}) as RestaurantBranding,
    location: (data.location ?? { lat: 0, lng: 0 }) as RestaurantLocation,
    deliveryRadiusKm: Number(data.deliveryRadiusKm ?? 0),
    deliveryFee: Number(data.deliveryFee ?? 0),
    supportsDelivery: Boolean(data.supportsDelivery ?? true),
    supportsTakeaway: Boolean(data.supportsTakeaway ?? true),
    openingHours: (data.openingHours ?? {}) as OpeningHoursMap,
    isOpen: Boolean(data.isOpen ?? false),
    status,
    deviceLastSeenAt: (data.deviceLastSeenAt ?? null) as Timestamp | null,
  };
}

function mapCategoryDoc(snap: QueryDocumentSnapshot<DocumentData>): CategoryDoc {
  const data = snap.data();
  return {
    id: snap.id,
    name: String(data.name ?? ''),
    order: Number(data.order ?? 0),
    hidden: Boolean(data.hidden ?? false),
    updatedAt: data.updatedAt as Timestamp | undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

function normalizeOptionList(raw: unknown): Array<{ label: string; price: number }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object')
    )
    .map((entry) => ({
      label: String(entry.label ?? '').trim(),
      price: Number(entry.price ?? 0),
    }))
    .filter(
      (entry) =>
        entry.label.length > 0 && Number.isFinite(entry.price) && entry.price >= 0
    );
}

function mapMenuItemDoc(snap: QueryDocumentSnapshot<DocumentData>): MenuItemDoc {
  const data = snap.data();
  const parsedPrice = Number(data.price ?? 0);
  return {
    id: snap.id,
    name: String(data.name ?? ''),
    categoryId: String(data.categoryId ?? ''),
    description: String(data.description ?? ''),
    ingredients: String(data.ingredients ?? ''),
    price: Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0,
    imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
    sizes: normalizeOptionList(data.sizes) as MenuItemSize[],
    addons: normalizeOptionList(data.addons) as MenuItemAddon[],
    calories: typeof data.calories === 'number' ? data.calories : null,
    visible: Boolean(data.visible ?? false),
    soldOut: Boolean(data.soldOut ?? false),
    deleted: Boolean(data.deleted ?? false),
    updatedAt: data.updatedAt as Timestamp | undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

/**
 * Fetches a restaurant by its public URL slug (no authentication required).
 * Filters `status in ['active', 'deactivated']` to satisfy firestore.rules
 * (requires composite index: restaurants slug ASC, status ASC).
 * Returns null if no matching public restaurant exists.
 */
export async function getRestaurantBySlug(slug: string): Promise<RestaurantDoc | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!normalizedSlug || !/^[a-z0-9-]+$/.test(normalizedSlug)) {
    return null;
  }

  const path = COLLECTION_PATHS.restaurants;
  try {
    const q = query(
      collection(db, path),
      where('slug', '==', normalizedSlug),
      where('status', 'in', [RestaurantStatus.ACTIVE, RestaurantStatus.DEACTIVATED]),
      limit(QUERY_LIMITS.RESTAURANT_BY_SLUG)
    );
    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      return null;
    }
    return mapRestaurantDoc(snapshot.docs[0]);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Re-reads a single restaurant document by ID (1 read) for cart/checkout revalidation.
 * Pass `{ fromServer: true }` to bypass the Firestore client cache and always read live server state.
 */
export async function getRestaurantById(
  restaurantId: string,
  options?: { fromServer?: boolean }
): Promise<RestaurantDoc | null> {
  if (!restaurantId || !restaurantId.trim()) return null;
  const path = `${COLLECTION_PATHS.restaurants}/${restaurantId}`;
  try {
    const ref = doc(db, COLLECTION_PATHS.restaurants, restaurantId);
    const snapshot = options?.fromServer ? await getDocFromServer(ref) : await getDoc(ref);
    if (!snapshot.exists()) return null;
    return mapRestaurantDoc(snapshot);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Re-reads bounded non-hidden categories (limit 50) for public menu rendering
 * and M7 hidden-category cart revalidation.
 * Pass `{ fromServer: true }` to bypass cache during live cart/checkout revalidation.
 */
export async function getVisibleCategories(
  restaurantId: string,
  options?: { fromServer?: boolean }
): Promise<CategoryDoc[]> {
  if (!restaurantId || !restaurantId.trim()) return [];
  const categoriesPath = COLLECTION_PATHS.categories(restaurantId);
  try {
    const categoriesQuery = query(
      collection(db, categoriesPath),
      where('hidden', '==', false),
      limit(QUERY_LIMITS.CATEGORIES_PUBLIC)
    );
    const categoriesSnap = options?.fromServer
      ? await getDocsFromServer(categoriesQuery)
      : await getDocs(categoriesQuery);
    return categoriesSnap.docs
      .map(mapCategoryDoc)
      .filter((c) => !c.hidden)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, categoriesPath);
  }
}

/**
 * Re-reads bounded visible menu items (limit 100) for cart/checkout revalidation.
 * Applies a defensive customer-side filter excluding `deleted === true` and `visible !== true`.
 * Pass `{ fromServer: true }` to bypass the Firestore client cache and always read live server state.
 */
export async function getVisibleMenuItems(
  restaurantId: string,
  options?: { fromServer?: boolean }
): Promise<MenuItemDoc[]> {
  if (!restaurantId || !restaurantId.trim()) return [];
  const itemsPath = COLLECTION_PATHS.menuItems(restaurantId);
  try {
    const itemsQuery = query(
      collection(db, itemsPath),
      where('visible', '==', true),
      limit(QUERY_LIMITS.MENU_ITEMS_PUBLIC)
    );
    const itemsSnap = options?.fromServer
      ? await getDocsFromServer(itemsQuery)
      : await getDocs(itemsQuery);
    return itemsSnap.docs
      .map(mapMenuItemDoc)
      .filter((item) => item.visible === true && item.deleted !== true)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, itemsPath);
  }
}

/**
 * Loads public non-hidden categories and visible non-deleted menu items for an active restaurant.
 * Uses bounded one-time reads only (zero realtime listeners).
 */
export async function getPublicMenu(restaurant: RestaurantDoc): Promise<PublicMenuPayload> {
  if (restaurant.status !== RestaurantStatus.ACTIVE) {
    return { restaurant, categories: [], items: [] };
  }

  const [categories, rawItems] = await Promise.all([
    getVisibleCategories(restaurant.id),
    getVisibleMenuItems(restaurant.id),
  ]);
  const items = filterPublicMenuItems(rawItems, categories);
  return { restaurant, categories, items };
}

// -----------------------------------------------------------------------------
// M7 Menu Management (Owner CRUD + Staff soldOut-only toggle)
// IMPORTANT: Every write uses `serverTimestamp()` for `updatedAt` (matches
// `request.time` in firestore.rules) and `actorUid` for `updatedBy`.
// -----------------------------------------------------------------------------

export interface ManagementMenuPayload {
  categories: CategoryDoc[];
  items: MenuItemDoc[];
}

/**
 * Bounded server fetch for `/restaurant/menu` (owner/staff).
 * Returns ALL categories (including `hidden: true`) and ALL menu items
 * (including `visible: false` and `deleted: true`). UI handles the "Show deleted" toggle.
 */
export async function getRestaurantMenuForManagement(
  restaurantId: string
): Promise<ManagementMenuPayload> {
  if (!restaurantId.trim()) return { categories: [], items: [] };
  const categoriesPath = COLLECTION_PATHS.categories(restaurantId);
  const itemsPath = COLLECTION_PATHS.menuItems(restaurantId);
  try {
    const [categoriesSnap, itemsSnap] = await Promise.all([
      getDocsFromServer(
        query(collection(db, categoriesPath), limit(QUERY_LIMITS.CATEGORIES_PUBLIC))
      ),
      getDocsFromServer(
        query(collection(db, itemsPath), limit(QUERY_LIMITS.MENU_ITEMS_PUBLIC))
      ),
    ]);
    const categories = categoriesSnap.docs
      .map(mapCategoryDoc)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const items = itemsSnap.docs
      .map(mapMenuItemDoc)
      .sort((a, b) => a.name.localeCompare(b.name));
    return { categories, items };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, itemsPath);
  }
}

export async function createCategory(
  restaurantId: string,
  categoryId: string,
  actorUid: string,
  draft: CategoryInputDraft
): Promise<void> {
  const path = `${COLLECTION_PATHS.categories(restaurantId)}/${categoryId}`;
  try {
    await setDoc(doc(db, COLLECTION_PATHS.categories(restaurantId), categoryId), {
      name: draft.name,
      order: draft.order,
      hidden: draft.hidden,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCategory(
  restaurantId: string,
  categoryId: string,
  actorUid: string,
  patch: Partial<CategoryInputDraft>
): Promise<void> {
  const path = `${COLLECTION_PATHS.categories(restaurantId)}/${categoryId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
    updatedBy: actorUid,
  };
  if (patch.name !== undefined) payload.name = patch.name;
  if (patch.order !== undefined) payload.order = patch.order;
  if (patch.hidden !== undefined) payload.hidden = patch.hidden;
  try {
    await updateDoc(doc(db, COLLECTION_PATHS.categories(restaurantId), categoryId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reorderCategories(
  restaurantId: string,
  actorUid: string,
  updates: readonly { id: string; order: number }[]
): Promise<void> {
  if (updates.length === 0) return;
  const path = COLLECTION_PATHS.categories(restaurantId);
  try {
    const batch = writeBatch(db);
    for (const entry of updates) {
      batch.update(doc(db, path, entry.id), {
        order: entry.order,
        updatedAt: serverTimestamp(),
        updatedBy: actorUid,
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createMenuItem(
  restaurantId: string,
  itemId: string,
  actorUid: string,
  data: NormalizedMenuItemWrite
): Promise<void> {
  const path = `${COLLECTION_PATHS.menuItems(restaurantId)}/${itemId}`;
  try {
    await setDoc(doc(db, COLLECTION_PATHS.menuItems(restaurantId), itemId), {
      name: data.name,
      categoryId: data.categoryId,
      description: data.description,
      ingredients: data.ingredients,
      price: data.price,
      imageUrl: data.imageUrl,
      sizes: data.sizes,
      addons: data.addons,
      calories: data.calories,
      visible: data.visible,
      soldOut: data.soldOut,
      deleted: data.deleted,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMenuItem(
  restaurantId: string,
  itemId: string,
  actorUid: string,
  data: NormalizedMenuItemWrite
): Promise<void> {
  const path = `${COLLECTION_PATHS.menuItems(restaurantId)}/${itemId}`;
  try {
    await updateDoc(doc(db, COLLECTION_PATHS.menuItems(restaurantId), itemId), {
      name: data.name,
      categoryId: data.categoryId,
      description: data.description,
      ingredients: data.ingredients,
      price: data.price,
      imageUrl: data.imageUrl,
      sizes: data.sizes,
      addons: data.addons,
      calories: data.calories,
      visible: data.visible,
      soldOut: data.soldOut,
      deleted: data.deleted,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Staff-allowed (and owner-allowed) one-tap sold-out toggle.
 * Updates STRICTLY `['soldOut', 'updatedAt', 'updatedBy']` with `serverTimestamp()`
 * so `isValidStaffSoldOutUpdate` passes without touching prices/visibility/metadata.
 */
export async function toggleMenuItemSoldOut(
  restaurantId: string,
  itemId: string,
  actorUid: string,
  nextSoldOut: boolean
): Promise<void> {
  const path = `${COLLECTION_PATHS.menuItems(restaurantId)}/${itemId}`;
  try {
    await updateDoc(doc(db, COLLECTION_PATHS.menuItems(restaurantId), itemId), {
      soldOut: nextSoldOut,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Owner soft-delete: removes item from public menu (`visible: false, deleted: true`).
 * Placed orders remain untouched because items are embedded snapshots.
 */
export async function softDeleteMenuItem(
  restaurantId: string,
  itemId: string,
  actorUid: string
): Promise<void> {
  const path = `${COLLECTION_PATHS.menuItems(restaurantId)}/${itemId}`;
  try {
    await updateDoc(doc(db, COLLECTION_PATHS.menuItems(restaurantId), itemId), {
      visible: false,
      deleted: true,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Owner restore: clears `deleted: false` while keeping `visible: false` so Owner
 * can review the item before publishing it back to the customer menu.
 */
export async function restoreMenuItem(
  restaurantId: string,
  itemId: string,
  actorUid: string
): Promise<void> {
  const path = `${COLLECTION_PATHS.menuItems(restaurantId)}/${itemId}`;
  try {
    await updateDoc(doc(db, COLLECTION_PATHS.menuItems(restaurantId), itemId), {
      deleted: false,
      visible: false,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function mapOrderDoc(snap: DocumentSnapshot<DocumentData>): OrderDoc {
  const data = snap.data() ?? {};
  return {
    id: snap.id,
    requestId: String(data.requestId ?? snap.id),
    customerId: String(data.customerId ?? ''),
    customerName: String(data.customerName ?? ''),
    customerPhone: String(data.customerPhone ?? ''),
    type:
      data.type === OrderType.DELIVERY ? OrderType.DELIVERY : OrderType.TAKEAWAY,
    address: (data.address ?? null) as DeliveryAddress | null,
    items: Array.isArray(data.items) ? (data.items as OrderItemSnapshot[]) : [],
    subtotal: Number(data.subtotal ?? 0),
    deliveryFee: Number(data.deliveryFee ?? 0),
    total: Number(data.total ?? 0),
    ...(Array.isArray(data.originalItems)
      ? { originalItems: data.originalItems as OrderItemSnapshot[] }
      : {}),
    ...(typeof data.originalSubtotal === 'number'
      ? { originalSubtotal: Number(data.originalSubtotal) }
      : {}),
    ...(typeof data.originalTotal === 'number'
      ? { originalTotal: Number(data.originalTotal) }
      : {}),
    status: Object.values(OrderStatus).includes(data.status as OrderStatus)
      ? (data.status as OrderStatus)
      : OrderStatus.PENDING,
    paymentStatus: Object.values(PaymentStatus).includes(data.paymentStatus as PaymentStatus)
      ? (data.paymentStatus as PaymentStatus)
      : PaymentStatus.DUE,
    expiresAt: data.expiresAt as Timestamp,
    extendedOnce: Boolean(data.extendedOnce ?? false),
    statusHistory: Array.isArray(data.statusHistory)
      ? (data.statusHistory as OrderStatusHistoryEntry[])
      : [],
    createdAt: data.createdAt as Timestamp,
    updatedAt: data.updatedAt as Timestamp,
    updatedBy: String(data.updatedBy ?? ''),
  };
}

/**
 * Reads a single order by deterministic ID (`requestId`) directly from the server.
 * Used for idempotent retry verification and the M4 confirmation screen.
 */
export async function getCustomerOrderById(
  restaurantId: string,
  orderId: string
): Promise<OrderDoc | null> {
  if (!restaurantId.trim() || !orderId.trim()) return null;
  const path = `${COLLECTION_PATHS.orders(restaurantId)}/${orderId}`;
  try {
    const snap = await getDocFromServer(doc(db, COLLECTION_PATHS.orders(restaurantId), orderId));
    if (!snap.exists()) return null;
    return mapOrderDoc(snap);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Creates a pending order at deterministic path `restaurants/{restaurantId}/orders/{requestId}`.
 * Uses `setDoc` (NEVER `addDoc`) so retries/double taps collide on the same ID and cannot duplicate.
 */
export async function createPendingOrderDoc(
  restaurantId: string,
  orderId: string,
  payload: PendingOrderWritePayload
): Promise<void> {
  await setDoc(doc(db, COLLECTION_PATHS.orders(restaurantId), orderId), payload);
}

/**
 * Reads an order directly from the server without wrapping the error, so idempotency
 * retry logic can inspect exact Firebase error codes (`permission-denied`, `unauthenticated`, `unavailable`).
 */
export async function getCustomerOrderByIdForRetry(
  restaurantId: string,
  orderId: string
): Promise<OrderDoc | null> {
  if (!restaurantId.trim() || !orderId.trim()) return null;
  const snap = await getDocFromServer(doc(db, COLLECTION_PATHS.orders(restaurantId), orderId));
  if (!snap.exists()) return null;
  return mapOrderDoc(snap);
}

export interface CustomerOrderHistoryPage {
  orders: OrderDoc[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

/**
 * Cursor-paginated own-order history for ONE restaurant (docs/workflows.md §1.4 step 5).
 * Requires composite index `orders` (`customerId` ASC, `createdAt` DESC).
 */
export async function getCustomerOrderHistory(
  restaurantId: string,
  customerId: string,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<CustomerOrderHistoryPage> {
  if (!restaurantId.trim() || !customerId.trim()) {
    return { orders: [], lastDoc: null, hasMore: false };
  }
  const path = COLLECTION_PATHS.orders(restaurantId);
  try {
    const constraints = [
      where('customerId', '==', customerId),
      orderBy('createdAt', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(QUERY_LIMITS.ORDER_HISTORY_PAGE),
    ];
    const snap = await getDocsFromServer(query(collection(db, path), ...constraints));
    const orders = snap.docs.map(mapOrderDoc);
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      orders,
      lastDoc,
      hasMore: snap.docs.length === QUERY_LIMITS.ORDER_HISTORY_PAGE,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Single bounded `limit(1)` query for the signed-in returning customer's latest order
 * strip on `/customer/:slug` (docs/workflows.md §1.4 step 4).
 */
export async function getLatestCustomerOrder(
  restaurantId: string,
  customerId: string
): Promise<OrderDoc | null> {
  if (!restaurantId.trim() || !customerId.trim()) return null;
  const path = COLLECTION_PATHS.orders(restaurantId);
  try {
    const q = query(
      collection(db, path),
      where('customerId', '==', customerId),
      orderBy('createdAt', 'desc'),
      limit(QUERY_LIMITS.LATEST_ORDER)
    );
    const snap = await getDocsFromServer(q);
    if (snap.empty) return null;
    return mapOrderDoc(snap.docs[0]);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export type CancelOrderOutcome =
  | { status: 'cancelled' }
  | { status: 'not_found' }
  | { status: 'not_pending'; currentStatus: OrderStatus }
  | { status: 'expired' }
  | { status: 'permission_denied' };

/**
 * Customer cancel-while-pending using `runTransaction` so concurrent restaurant
 * accept/reject actions resolve first-write-wins. Updates strictly the 4 fields
 * allowed by `firestore.rules`: `status`, `statusHistory`, `updatedAt`, `updatedBy`.
 */
export async function cancelPendingOrder(
  restaurantId: string,
  orderId: string,
  customerId: string,
  rawReason?: string
): Promise<CancelOrderOutcome> {
  const orderRef = doc(db, COLLECTION_PATHS.orders(restaurantId), orderId);
  const cleanReason = rawReason ? sanitizeCancelReason(rawReason.slice(0, MAX_CANCEL_REASON_LENGTH)) : null;

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) {
        return { status: 'not_found' };
      }

      const data = snap.data();
      if (String(data.customerId ?? '') !== customerId) {
        return { status: 'permission_denied' };
      }

      const currentStatusRaw = String(data.status ?? OrderStatus.PENDING);
      const currentStatus = Object.values(OrderStatus).includes(currentStatusRaw as OrderStatus)
        ? (currentStatusRaw as OrderStatus)
        : OrderStatus.PENDING;

      if (currentStatus !== OrderStatus.PENDING) {
        return { status: 'not_pending', currentStatus };
      }

      const expiresMs = toMillisSafe(data.expiresAt);
      if (expiresMs !== null && Date.now() > expiresMs) {
        return { status: 'expired' };
      }

      const prevHistory = Array.isArray(data.statusHistory)
        ? (data.statusHistory as OrderStatusHistoryEntry[])
        : [];

      const historyEntry: OrderStatusHistoryEntry = {
        from: OrderStatus.PENDING,
        to: OrderStatus.CANCELLED,
        updatedBy: customerId,
        updatedAt: Timestamp.now(),
        ...(cleanReason ? { reason: cleanReason } : {}),
      };

      tx.update(orderRef, {
        status: OrderStatus.CANCELLED,
        statusHistory: [...prevHistory, historyEntry],
        updatedAt: serverTimestamp(),
        updatedBy: customerId,
      });

      return { status: 'cancelled' };
    });
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
    if (code === 'permission-denied' || code.includes('permission-denied')) {
      return { status: 'permission_denied' };
    }
    throw error;
  }
}

/**
 * M6: Reads active restaurant orders (pending, accepted, ready, out_for_delivery)
 * directly from the server, capped at 50 (requires composite index `orders`:
 * `status` ASC, `createdAt` DESC).
 */
export async function getRestaurantActiveOrders(restaurantId: string): Promise<OrderDoc[]> {
  if (!restaurantId.trim()) return [];
  const path = COLLECTION_PATHS.orders(restaurantId);
  try {
    const q = query(
      collection(db, path),
      where('status', 'in', [
        OrderStatus.PENDING,
        OrderStatus.ACCEPTED,
        OrderStatus.READY,
        OrderStatus.OUT_FOR_DELIVERY,
      ]),
      orderBy('createdAt', 'desc'),
      limit(QUERY_LIMITS.RESTAURANT_ACTIVE_ORDERS)
    );
    const snap = await getDocsFromServer(q);
    return snap.docs.map(mapOrderDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface RestaurantOrderHistoryPage {
  orders: OrderDoc[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

/**
 * M6: Cursor-paginated order history for one restaurant (`limit(20)`).
 * Note: `expired` is lazy-computed and never a Firestore filter value.
 */
export async function getRestaurantOrderHistory(
  restaurantId: string,
  filter: RestaurantHistoryFilter,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<RestaurantOrderHistoryPage> {
  if (!restaurantId.trim()) {
    return { orders: [], lastDoc: null, hasMore: false };
  }
  const path = COLLECTION_PATHS.orders(restaurantId);
  try {
    const constraints = [
      ...(filter !== 'all' ? [where('status', '==', filter)] : []),
      orderBy('createdAt', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(QUERY_LIMITS.RESTAURANT_HISTORY_PAGE),
    ];
    const snap = await getDocsFromServer(query(collection(db, path), ...constraints));
    const orders = snap.docs.map(mapOrderDoc);
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      orders,
      lastDoc,
      hasMore: snap.docs.length === QUERY_LIMITS.RESTAURANT_HISTORY_PAGE,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export type TransitionOrderOutcome =
  | { status: 'updated'; newStatus: OrderStatus }
  | { status: 'not_found' }
  | { status: 'stale_state'; currentStatus: OrderStatus }
  | { status: 'expired' }
  | { status: 'invalid'; message: string }
  | { status: 'permission_denied' };

/**
 * M6: First-write-wins transactional order transition for owner/staff.
 * Independently enforced by `isValidRestaurantOrderUpdate` in `firestore.rules`.
 */
export async function transitionOrderStatus(
  restaurantId: string,
  orderId: string,
  actorUid: string,
  expectedFromStatus: OrderStatus,
  targetStatus: OrderStatus,
  options?: {
    reason?: string;
    paymentStatus?: PaymentStatus;
  }
): Promise<TransitionOrderOutcome> {
  const orderRef = doc(db, COLLECTION_PATHS.orders(restaurantId), orderId);
  const cleanReason = options?.reason ? sanitizeStaffReason(options.reason) : '';

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) {
        return { status: 'not_found' };
      }

      const data = snap.data();
      const liveStatusRaw = String(data.status ?? OrderStatus.PENDING);
      const liveStatus = Object.values(OrderStatus).includes(liveStatusRaw as OrderStatus)
        ? (liveStatusRaw as OrderStatus)
        : OrderStatus.PENDING;

      if (liveStatus !== expectedFromStatus) {
        return { status: 'stale_state', currentStatus: liveStatus };
      }

      const orderType =
        data.type === OrderType.DELIVERY ? OrderType.DELIVERY : OrderType.TAKEAWAY;
      const check = evaluateRestaurantTransition(
        {
          status: liveStatus,
          type: orderType,
          expiresAt: data.expiresAt as Timestamp,
        },
        targetStatus,
        {
          reason: cleanReason,
          paymentStatus: options?.paymentStatus,
          nowMs: Date.now(),
        }
      );

      if (!check.allowed) {
        if (
          liveStatus === OrderStatus.PENDING &&
          targetStatus === OrderStatus.ACCEPTED &&
          (check.error ?? '').toLowerCase().includes('deadline')
        ) {
          return { status: 'expired' };
        }
        return { status: 'invalid', message: check.error ?? 'Transition not allowed.' };
      }

      const prevHistory = Array.isArray(data.statusHistory)
        ? (data.statusHistory as OrderStatusHistoryEntry[])
        : [];

      const entry: OrderStatusHistoryEntry = {
        from: liveStatus,
        to: targetStatus,
        updatedBy: actorUid,
        updatedAt: Timestamp.now(),
        ...(cleanReason ? { reason: cleanReason } : {}),
      };

      const updatePayload: Record<string, unknown> = {
        status: targetStatus,
        statusHistory: [...prevHistory, entry],
        updatedAt: serverTimestamp(),
        updatedBy: actorUid,
      };
      if (options?.paymentStatus !== undefined) {
        updatePayload.paymentStatus = options.paymentStatus;
      }

      tx.update(orderRef, updatePayload);
      return { status: 'updated', newStatus: targetStatus };
    });
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
    if (code === 'permission-denied' || code.includes('permission-denied')) {
      return { status: 'permission_denied' };
    }
    throw error;
  }
}

export type ExtendOrderOutcome =
  | { status: 'extended'; newExpiresAtMs: number }
  | { status: 'not_found' }
  | { status: 'not_pending'; currentStatus: OrderStatus }
  | { status: 'already_extended' }
  | { status: 'expired' }
  | { status: 'permission_denied' };

/**
 * M8: Single-use +10 min deadline extension for pending orders only.
 * Enforced independently by `isValidRestaurantOrderUpdate` in `firestore.rules`.
 */
export async function extendOrderDeadlineOnce(
  restaurantId: string,
  orderId: string,
  actorUid: string,
  reason?: string
): Promise<ExtendOrderOutcome> {
  const orderRef = doc(db, COLLECTION_PATHS.orders(restaurantId), orderId);
  const cleanReason = getExtensionReason(reason);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) {
        return { status: 'not_found' };
      }

      const data = snap.data();
      const liveStatusRaw = String(data.status ?? OrderStatus.PENDING);
      const liveStatus = Object.values(OrderStatus).includes(liveStatusRaw as OrderStatus)
        ? (liveStatusRaw as OrderStatus)
        : OrderStatus.PENDING;

      const check = canExtendOrderDeadline(
        {
          status: liveStatus,
          expiresAt: data.expiresAt as Timestamp,
          extendedOnce: Boolean(data.extendedOnce ?? false),
        },
        Date.now()
      );
      if (!check.allowed) {
        if (check.code === 'already_extended') return { status: 'already_extended' };
        if (check.code === 'expired') return { status: 'expired' };
        return { status: 'not_pending', currentStatus: liveStatus };
      }

      const nextExpiresAtMs =
        computeExtendedExpiresAtMs(data.expiresAt) ?? Date.now() + EXTEND_DEADLINE_MS;
      const prevHistory = Array.isArray(data.statusHistory)
        ? (data.statusHistory as OrderStatusHistoryEntry[])
        : [];
      const entry: OrderStatusHistoryEntry = {
        from: OrderStatus.PENDING,
        to: OrderStatus.PENDING,
        updatedBy: actorUid,
        updatedAt: Timestamp.now(),
        reason: cleanReason,
      };

      tx.update(orderRef, {
        expiresAt: Timestamp.fromMillis(nextExpiresAtMs),
        extendedOnce: true,
        statusHistory: [...prevHistory, entry],
        updatedAt: serverTimestamp(),
        updatedBy: actorUid,
      });

      return { status: 'extended', newExpiresAtMs: nextExpiresAtMs };
    });
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
    if (code === 'permission-denied' || code.includes('permission-denied')) {
      return { status: 'permission_denied' };
    }
    throw error;
  }
}

export type ApplyOrderItemChangeOutcome =
  | { status: 'updated'; subtotal: number; total: number; isFirstEdit: boolean }
  | { status: 'not_found' }
  | { status: 'stale_state'; currentStatus: OrderStatus }
  | { status: 'expired' }
  | { status: 'empty_items' }
  | { status: 'invalid'; message: string }
  | { status: 'permission_denied' };

/**
 * M8: Replace or remove items on a `pending` (before expiry) or `accepted` order.
 * Implements Option A write-once `originalItems`/`originalSubtotal`/`originalTotal`:
 * first edit persists them from `prev`, subsequent edits omit them so Firestore
 * preserves them unchanged. `deliveryFee` is never mutated.
 */
export async function applyOrderItemChange(
  restaurantId: string,
  orderId: string,
  actorUid: string,
  input: {
    nextItems: readonly OrderItemSnapshot[];
    reason: string;
  }
): Promise<ApplyOrderItemChangeOutcome> {
  if (input.nextItems.length === 0) {
    return { status: 'empty_items' };
  }
  if (input.nextItems.length > MAX_ORDER_ITEMS_CAP) {
    return {
      status: 'invalid',
      message: `Orders can contain at most ${MAX_ORDER_ITEMS_CAP} line items.`,
    };
  }
  const cleanReason = sanitizeUnavailableReason(input.reason);
  if (cleanReason.length < 1) {
    return {
      status: 'invalid',
      message: 'A short reason is required when updating order items.',
    };
  }

  const orderRef = doc(db, COLLECTION_PATHS.orders(restaurantId), orderId);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) {
        return { status: 'not_found' };
      }

      const data = snap.data();
      const liveStatusRaw = String(data.status ?? OrderStatus.PENDING);
      const liveStatus = Object.values(OrderStatus).includes(liveStatusRaw as OrderStatus)
        ? (liveStatusRaw as OrderStatus)
        : OrderStatus.PENDING;

      const check = canModifyOrderItems(
        { status: liveStatus, expiresAt: data.expiresAt as Timestamp },
        Date.now()
      );
      if (!check.allowed) {
        if (check.code === 'expired') return { status: 'expired' };
        return { status: 'stale_state', currentStatus: liveStatus };
      }

      const normalizedNext = input.nextItems.map((item) => normalizeOrderItemSnapshot(item));
      const deliveryFee = Number(data.deliveryFee ?? 0);
      const { subtotal, total } = recomputeOrderTotals(normalizedNext, deliveryFee);

      const originalPayload = buildOriginalSnapshotFields({
        items: Array.isArray(data.items) ? (data.items as OrderItemSnapshot[]) : [],
        subtotal: Number(data.subtotal ?? 0),
        total: Number(data.total ?? 0),
        originalItems: Array.isArray(data.originalItems)
          ? (data.originalItems as OrderItemSnapshot[])
          : undefined,
        originalSubtotal:
          typeof data.originalSubtotal === 'number' ? Number(data.originalSubtotal) : undefined,
        originalTotal:
          typeof data.originalTotal === 'number' ? Number(data.originalTotal) : undefined,
      });

      const prevHistory = Array.isArray(data.statusHistory)
        ? (data.statusHistory as OrderStatusHistoryEntry[])
        : [];
      const entry: OrderStatusHistoryEntry = {
        from: liveStatus,
        to: liveStatus,
        updatedBy: actorUid,
        updatedAt: Timestamp.now(),
        reason: cleanReason,
      };

      const updatePayload: Record<string, unknown> = {
        items: normalizedNext,
        subtotal,
        total,
        statusHistory: [...prevHistory, entry],
        updatedAt: serverTimestamp(),
        updatedBy: actorUid,
        ...originalPayload.fields,
      };

      tx.update(orderRef, updatePayload);
      return {
        status: 'updated',
        subtotal,
        total,
        isFirstEdit: originalPayload.isFirstEdit,
      };
    });
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
    if (code === 'permission-denied' || code.includes('permission-denied')) {
      return { status: 'permission_denied' };
    }
    throw error;
  }
}

/**
 * M6: Updates ONLY `isOpen` and/or `deviceLastSeenAt == serverTimestamp()` on
 * `restaurants/{restaurantId}` (no `updatedAt` field exists on restaurants).
 */
export async function updateRestaurantAvailability(
  restaurantId: string,
  patch: { isOpen?: boolean; sendHeartbeat?: boolean }
): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (typeof patch.isOpen === 'boolean') {
    payload.isOpen = patch.isOpen;
  }
  if (patch.sendHeartbeat) {
    payload.deviceLastSeenAt = serverTimestamp();
  }
  if (Object.keys(payload).length === 0) return;

  const path = `${COLLECTION_PATHS.restaurants}/${restaurantId}`;
  try {
    await updateDoc(doc(db, COLLECTION_PATHS.restaurants, restaurantId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function getTenantCustomerProfile(
  restaurantId: string,
  uid: string
): Promise<TenantCustomerDoc | null> {
  if (!restaurantId.trim() || !uid.trim()) return null;
  const path = `${COLLECTION_PATHS.customers(restaurantId)}/${uid}`;
  try {
    const snap = await getDoc(doc(db, COLLECTION_PATHS.customers(restaurantId), uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid ?? snap.id),
      name: typeof data.name === 'string' ? data.name : '',
      phone: typeof data.phone === 'string' ? data.phone : '',
      savedAddresses: Array.isArray(data.savedAddresses)
        ? (data.savedAddresses as DeliveryAddress[])
        : [],
      lastOrderId: typeof data.lastOrderId === 'string' ? data.lastOrderId : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Creates or updates `restaurants/{restaurantId}/customers/{uid}` using ONLY allowed rule keys.
 */
export async function upsertTenantCustomerProfile(
  restaurantId: string,
  profile: {
    uid: string;
    name: string;
    phone: string;
    savedAddresses: DeliveryAddress[];
    lastOrderId: string | null;
  }
): Promise<void> {
  const path = `${COLLECTION_PATHS.customers(restaurantId)}/${profile.uid}`;
  const docPayload = {
    uid: profile.uid,
    name: profile.name.trim().slice(0, 120),
    phone: profile.phone.trim().slice(0, 20),
    savedAddresses: profile.savedAddresses.slice(0, 10),
    lastOrderId: profile.lastOrderId ? profile.lastOrderId.slice(0, 128) : null,
  };
  try {
    await setDoc(doc(db, COLLECTION_PATHS.customers(restaurantId), profile.uid), docPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getOwnUserProfile(uid: string): Promise<UserProfileDoc | null> {
  if (!uid.trim()) return null;
  const path = `${COLLECTION_PATHS.users}/${uid}`;
  try {
    const snap = await getDoc(doc(db, COLLECTION_PATHS.users, uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid ?? snap.id),
      name: typeof data.name === 'string' ? data.name : '',
      phone: typeof data.phone === 'string' ? data.phone : '',
      email: typeof data.email === 'string' ? data.email : '',
      active: data.active !== false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Privilege-safe write to `users/{uid}`:
 * - On create: writes `['uid', 'name', 'phone', 'email', 'active: true']` (no `role`/`restaurantId`).
 * - On update: updates ONLY `['name', 'phone', 'email']` so `active` and `uid` stay untouched.
 */
export async function upsertOwnUserProfile(profile: {
  uid: string;
  name: string;
  phone: string;
  email: string;
}): Promise<void> {
  const path = `${COLLECTION_PATHS.users}/${profile.uid}`;
  const ref = doc(db, COLLECTION_PATHS.users, profile.uid);
  const safeFields = {
    name: profile.name.trim().slice(0, 120),
    phone: profile.phone.trim().slice(0, 20),
    email: profile.email.trim().slice(0, 200),
  };

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid: profile.uid,
        ...safeFields,
        active: true,
      });
    } else {
      await updateDoc(ref, safeFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
