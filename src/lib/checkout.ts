import { Timestamp, serverTimestamp, type FieldValue } from 'firebase/firestore';
import { computeCartSubtotal, roundCurrency, toOrderItemSnapshots, type CartLineItem, type StorageLike } from './cart';
import {
  OrderStatus,
  OrderType,
  PaymentStatus,
  type DeliveryAddress,
  type OrderDoc,
  type RestaurantDoc,
} from './models';

export const CHECKOUT_REQUEST_PREFIX = 'op_checkout_req_v1:';
export const MAX_ORDER_LINE_ITEMS = 10; // Matches firestore.rules areAllOrderItemsValid cap
export const MAX_SAVED_ADDRESSES = 10; // Matches firestore.rules customers/{uid} cap
export const ORDER_EXPIRY_MINUTES = 10; // Matches docs/workflows.md §4 (10 min pending window)

export function getCheckoutRequestKey(restaurantId: string): string {
  return `${CHECKOUT_REQUEST_PREFIX}${restaurantId}`;
}

function getDefaultSessionStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function generateRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `ord_${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreateCheckoutRequestId(
  restaurantId: string,
  storage: StorageLike | null = getDefaultSessionStorage()
): string {
  if (!restaurantId) return generateRequestId();
  const key = getCheckoutRequestKey(restaurantId);
  if (storage) {
    try {
      const existing = storage.getItem(key);
      if (existing && /^[a-zA-Z0-9_-]{12,128}$/.test(existing)) {
        return existing;
      }
    } catch {
      // Ignore storage read errors
    }
  }
  const fresh = generateRequestId();
  if (storage) {
    try {
      storage.setItem(key, fresh);
    } catch {
      // Ignore storage write errors
    }
  }
  return fresh;
}

export function clearCheckoutRequestId(
  restaurantId: string,
  storage: StorageLike | null = getDefaultSessionStorage()
): void {
  if (!restaurantId || !storage) return;
  try {
    storage.removeItem(getCheckoutRequestKey(restaurantId));
  } catch {
    // Ignore storage remove errors
  }
}

/**
 * Detects embedded in-app browsers (Instagram, Facebook, WebView) where Google
 * OAuth popup/redirect sign-in is blocked per docs/workflows.md §1.3 & §8.
 */
export function isInAppBrowser(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!ua) return false;
  return /Instagram|FBAN|FBAV|FB_IAB|Line\/|Twitter|Snapchat|MicroMessenger|;\s*wv\)/i.test(
    ua
  );
}

/**
 * Validates and normalizes an unverified customer phone number (8..20 chars per rules).
 */
export function normalizeCustomerPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[^\d+\s()-]/g, '').replace(/\s+/g, ' ');
  return cleaned.slice(0, 20);
}

export function isValidCustomerPhone(raw: string): boolean {
  const normalized = normalizeCustomerPhone(raw);
  if (normalized.length < 8 || normalized.length > 20) return false;
  const digits = normalized.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function sanitizeDeliveryAddress(addr: DeliveryAddress): DeliveryAddress {
  const sanitized: DeliveryAddress = {
    flatOrHouse: addr.flatOrHouse.trim().slice(0, 200),
    street: addr.street.trim().slice(0, 200),
    lat: Number(addr.lat),
    lng: Number(addr.lng),
  };
  const label = addr.label?.trim();
  if (label) {
    sanitized.label = label.slice(0, 60);
  }
  const landmark = addr.landmark?.trim();
  if (landmark) {
    sanitized.landmark = landmark.slice(0, 200);
  }
  return sanitized;
}

export function upsertSavedAddresses(
  existing: readonly DeliveryAddress[],
  nextAddress: DeliveryAddress
): DeliveryAddress[] {
  const clean = sanitizeDeliveryAddress(nextAddress);
  const key = (a: DeliveryAddress) =>
    `${a.flatOrHouse.toLowerCase()}|${a.street.toLowerCase()}|${a.lat.toFixed(5)}|${a.lng.toFixed(5)}`;
  const targetKey = key(clean);
  const filtered = existing.filter((entry) => key(entry) !== targetKey);
  return [clean, ...filtered].slice(0, MAX_SAVED_ADDRESSES);
}

export function computeDeliveryFeeForType(
  restaurant: Pick<RestaurantDoc, 'deliveryFee'>,
  orderType: OrderType
): number {
  if (orderType === OrderType.TAKEAWAY) return 0;
  return roundCurrency(Number(restaurant.deliveryFee ?? 0));
}

export interface PendingOrderWritePayload {
  requestId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  type: OrderType;
  address: DeliveryAddress | null;
  items: ReturnType<typeof toOrderItemSnapshots>;
  subtotal: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus.PENDING;
  paymentStatus: PaymentStatus.DUE;
  expiresAt: Timestamp;
  extendedOnce: false;
  statusHistory: Array<{
    from: null;
    to: OrderStatus.PENDING;
    updatedBy: string;
    // Client Timestamp required because Firestore forbids serverTimestamp() inside arrays.
    updatedAt: Timestamp;
  }>;
  createdAt: FieldValue;
  updatedAt: FieldValue;
  updatedBy: string;
}

export interface BuildOrderInput {
  requestId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  orderType: OrderType;
  address: DeliveryAddress | null;
  cartItems: readonly CartLineItem[];
  restaurant: Pick<RestaurantDoc, 'deliveryFee'>;
  now?: Date;
}

export function buildPendingOrderPayload(input: BuildOrderInput): PendingOrderWritePayload {
  if (input.cartItems.length < 1) {
    throw new Error('Cart is empty.');
  }
  if (input.cartItems.length > MAX_ORDER_LINE_ITEMS) {
    throw new Error(
      `Maximum ${MAX_ORDER_LINE_ITEMS} line items allowed per order. Remove extra lines to continue.`
    );
  }

  const now = input.now ?? new Date();
  const expiresAt = Timestamp.fromMillis(now.getTime() + ORDER_EXPIRY_MINUTES * 60 * 1000);
  const clientUpdatedAt = Timestamp.fromMillis(now.getTime());

  const items = toOrderItemSnapshots(input.cartItems);
  const subtotal = computeCartSubtotal(input.cartItems);
  const deliveryFee = computeDeliveryFeeForType(input.restaurant, input.orderType);
  const total = roundCurrency(subtotal + deliveryFee);

  return {
    requestId: input.requestId,
    customerId: input.customerId,
    customerName: input.customerName.trim().slice(0, 120),
    customerPhone: normalizeCustomerPhone(input.customerPhone),
    type: input.orderType,
    address:
      input.orderType === OrderType.DELIVERY && input.address
        ? sanitizeDeliveryAddress(input.address)
        : null,
    items,
    subtotal,
    deliveryFee,
    total,
    status: OrderStatus.PENDING,
    paymentStatus: PaymentStatus.DUE,
    expiresAt,
    extendedOnce: false,
    statusHistory: [
      {
        from: null,
        to: OrderStatus.PENDING,
        updatedBy: input.customerId,
        updatedAt: clientUpdatedAt,
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: input.customerId,
  };
}

export function getFirebaseErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code: unknown }).code);
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('permission-denied') || msg.includes('PERMISSION_DENIED')) {
    return 'permission-denied';
  }
  if (msg.includes('unauthenticated') || msg.includes('UNAUTHENTICATED')) {
    return 'unauthenticated';
  }
  if (msg.includes('unavailable') || msg.includes('network')) {
    return 'unavailable';
  }
  return '';
}

export function isAuthExpiredError(error: unknown): boolean {
  const code = getFirebaseErrorCode(error);
  return code === 'unauthenticated' || code === 'auth/id-token-expired' || code === 'auth/user-token-expired';
}

export function isNetworkLikeError(error: unknown): boolean {
  const code = getFirebaseErrorCode(error);
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'failed-precondition' ||
    (error instanceof Error && /offline|network|fetch|timeout/i.test(error.message))
  );
}

export interface IdempotentOrderDeps {
  writeOrder: (restaurantId: string, orderId: string, payload: PendingOrderWritePayload) => Promise<void>;
  readOrder: (restaurantId: string, orderId: string) => Promise<OrderDoc | null>;
}

export type SubmitOrderOutcome =
  | {
      status: 'created' | 'already_exists';
      orderId: string;
    }
  | {
      status: 'auth_expired';
      orderId: string;
      message: string;
    }
  | {
      status: 'network_uncertain';
      orderId: string;
      message: string;
    }
  | {
      status: 'error';
      orderId: string;
      message: string;
    };

const RULES_REJECTED_ORDER_MESSAGE =
  'The order was rejected by security rules. Confirm the restaurant is open, prices are current, and your account is active.';

function isCheckoutDebugEnabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem('debug_checkout') === '1';
  } catch {
    return false;
  }
}

/**
 * Creates a pending order using deterministic doc ID `requestId` (`setDoc`, never `addDoc`).
 * On `permission-denied` (e.g., double tap / retry hitting existing doc where `update` is denied)
 * or network-like error, reads the doc via `getDocFromServer` to confirm whether this exact
 * customer's order already exists before surfacing an error.
 *
 * Opt-in diagnostics: set `localStorage.setItem('debug_checkout', '1')` in DevTools to log
 * the exact outgoing payload and full Firestore error (`code`, `message`) via `console.error`.
 */
export async function submitOrderWithIdempotency(
  restaurantId: string,
  payload: PendingOrderWritePayload,
  deps: IdempotentOrderDeps,
  onCheckingExisting?: () => void
): Promise<SubmitOrderOutcome> {
  const orderId = payload.requestId;
  const debug = isCheckoutDebugEnabled();

  if (debug) {
    console.error('[debug_checkout] outgoing pending order create', {
      path: `restaurants/${restaurantId}/orders/${orderId}`,
      restaurantId,
      orderId,
      payload,
    });
  }

  try {
    await deps.writeOrder(restaurantId, orderId, payload);
    return { status: 'created', orderId };
  } catch (error) {
    const code = getFirebaseErrorCode(error);
    if (debug) {
      console.error('[debug_checkout] writeOrder failed', {
        path: `restaurants/${restaurantId}/orders/${orderId}`,
        code: code || (typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : ''),
        message: error instanceof Error ? error.message : String(error),
        error,
      });
    }

    if (isAuthExpiredError(error)) {
      return {
        status: 'auth_expired',
        orderId,
        message: 'Your session expired. Sign in again to complete your order — your cart and request ID are preserved.',
      };
    }

    const shouldCheckExisting = code === 'permission-denied' || isNetworkLikeError(error);

    if (shouldCheckExisting) {
      onCheckingExisting?.();
      try {
        const existing = await deps.readOrder(restaurantId, orderId);
        if (
          existing &&
          existing.customerId === payload.customerId &&
          existing.requestId === payload.requestId
        ) {
          return { status: 'already_exists', orderId };
        }
      } catch (checkError) {
        if (debug) {
          console.error('[debug_checkout] readOrder check failed', {
            path: `restaurants/${restaurantId}/orders/${orderId}`,
            code: getFirebaseErrorCode(checkError),
            message: checkError instanceof Error ? checkError.message : String(checkError),
            error: checkError,
          });
        }
        if (isAuthExpiredError(checkError)) {
          return {
            status: 'auth_expired',
            orderId,
            message: 'Your session expired while checking your order. Sign in again to retry safely.',
          };
        }
        if (
          code === 'permission-denied' &&
          getFirebaseErrorCode(checkError) === 'permission-denied'
        ) {
          return {
            status: 'error',
            orderId,
            message: RULES_REJECTED_ORDER_MESSAGE,
          };
        }
        return {
          status: 'network_uncertain',
          orderId,
          message:
            'Connection interrupted while checking your order status. Retry safely — your cart and request ID are kept so a duplicate order cannot be created.',
        };
      }

      if (isNetworkLikeError(error)) {
        return {
          status: 'network_uncertain',
          orderId,
          message:
            'Network failed before the order was confirmed. Tap Retry — the same request ID guarantees only one order can exist.',
        };
      }
    }

    const rawMessage = error instanceof Error ? error.message : 'Unable to place order.';
    return {
      status: 'error',
      orderId,
      message: code === 'permission-denied' ? RULES_REJECTED_ORDER_MESSAGE : rawMessage,
    };
  }
}

// -----------------------------------------------------------------------------
// M8 Client-Side Same-Cart Duplicate Warning (docs/workflows.md §6)
// Scoped per tenant in localStorage with a 5-minute window.
// Limitation: same device/browser only (no cross-device check on Spark plan).
// -----------------------------------------------------------------------------
export const LAST_ORDER_STORAGE_PREFIX = 'op_last_order_v1:';
export const DUPLICATE_CART_WINDOW_MS = 5 * 60 * 1000;

export interface RecentOrderFingerprintRecord {
  orderId: string;
  fingerprint: string;
  placedAtMs: number;
  orderType: OrderType;
  total?: number;
}

function getDefaultLocalStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function getLastOrderStorageKey(restaurantId: string): string {
  return `${LAST_ORDER_STORAGE_PREFIX}${restaurantId}`;
}

export function computeCartFingerprint(
  cartItems: readonly CartLineItem[],
  orderType: OrderType
): string {
  const normalizedLines = cartItems
    .map((line) => {
      const addonKey = [...line.addons]
        .map((a) => `${a.label.trim().toLowerCase()}:${Number(a.price).toFixed(2)}`)
        .sort()
        .join(',');
      const sizeKey = (line.sizeLabel ?? '').trim().toLowerCase();
      const noteKey = (line.note ?? '').trim().toLowerCase();
      return `${line.itemId}|${sizeKey}|${addonKey}|${line.quantity}|${noteKey}`;
    })
    .sort()
    .join('||');
  return `${orderType}::${normalizedLines}`;
}

export function loadRecentOrderFingerprint(
  restaurantId: string,
  storage: StorageLike | null = getDefaultLocalStorage()
): RecentOrderFingerprintRecord | null {
  if (!restaurantId || !storage) return null;
  try {
    const raw = storage.getItem(getLastOrderStorageKey(restaurantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RecentOrderFingerprintRecord>;
    if (
      typeof parsed.orderId === 'string' &&
      parsed.orderId.length > 0 &&
      typeof parsed.fingerprint === 'string' &&
      parsed.fingerprint.length > 0 &&
      typeof parsed.placedAtMs === 'number' &&
      Number.isFinite(parsed.placedAtMs)
    ) {
      return {
        orderId: parsed.orderId,
        fingerprint: parsed.fingerprint,
        placedAtMs: parsed.placedAtMs,
        orderType:
          parsed.orderType === OrderType.DELIVERY ? OrderType.DELIVERY : OrderType.TAKEAWAY,
        ...(typeof parsed.total === 'number' ? { total: parsed.total } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveRecentOrderFingerprint(
  restaurantId: string,
  record: RecentOrderFingerprintRecord,
  storage: StorageLike | null = getDefaultLocalStorage()
): void {
  if (!restaurantId || !storage) return;
  try {
    storage.setItem(getLastOrderStorageKey(restaurantId), JSON.stringify(record));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

export function isRecentDuplicateCart(
  record: RecentOrderFingerprintRecord | null,
  fingerprint: string,
  nowMs: number = Date.now(),
  windowMs: number = DUPLICATE_CART_WINDOW_MS
): boolean {
  if (!record || !fingerprint) return false;
  if (record.fingerprint !== fingerprint) return false;
  const elapsed = nowMs - record.placedAtMs;
  return elapsed >= 0 && elapsed <= windowMs;
}

