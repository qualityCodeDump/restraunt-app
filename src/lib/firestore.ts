import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  query,
  where,
  type DocumentData,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
  type Timestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import {
  COLLECTION_PATHS,
  RestaurantStatus,
  type CategoryDoc,
  type MenuItemAddon,
  type MenuItemDoc,
  type MenuItemSize,
  type OpeningHoursMap,
  type PublicMenuPayload,
  type RestaurantBranding,
  type RestaurantDoc,
  type RestaurantLocation,
} from './models';

// Bounded query limits per docs/rules.md §1.6 (no unbounded collection scans)
export const QUERY_LIMITS = {
  RESTAURANT_BY_SLUG: 1,
  CATEGORIES_PUBLIC: 50,
  MENU_ITEMS_PUBLIC: 100,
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
    visible: Boolean(data.visible ?? true),
    soldOut: Boolean(data.soldOut ?? false),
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
 * Re-reads bounded visible menu items (limit 100) for cart/checkout revalidation.
 * Preferred over per-item getDoc to avoid 403 permission errors on hidden items.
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
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, itemsPath);
  }
}

/**
 * Loads public non-hidden categories and visible menu items for an active restaurant.
 * Uses bounded one-time reads only (zero realtime listeners).
 */
export async function getPublicMenu(restaurant: RestaurantDoc): Promise<PublicMenuPayload> {
  if (restaurant.status !== RestaurantStatus.ACTIVE) {
    return { restaurant, categories: [], items: [] };
  }

  const categoriesPath = COLLECTION_PATHS.categories(restaurant.id);
  let categories: CategoryDoc[] = [];

  try {
    const categoriesQuery = query(
      collection(db, categoriesPath),
      where('hidden', '==', false),
      limit(QUERY_LIMITS.CATEGORIES_PUBLIC)
    );
    const categoriesSnap = await getDocs(categoriesQuery);
    categories = categoriesSnap.docs
      .map(mapCategoryDoc)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, categoriesPath);
  }

  const items = await getVisibleMenuItems(restaurant.id);
  return { restaurant, categories, items };
}
