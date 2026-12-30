import {
  OrderStatus,
  OrderType,
  type OrderDoc,
  type OrderStatusHistoryEntry,
} from './models';

export const POLL_INTERVAL_MS = 30_000;
export const ORDER_HISTORY_PAGE_SIZE = 10;
export const MAX_CANCEL_REASON_LENGTH = 200;

export function toMillisSafe(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'object') {
    const maybeTs = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      const ms = maybeTs.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof maybeTs.seconds === 'number' && Number.isFinite(maybeTs.seconds)) {
      const nanos = typeof maybeTs.nanoseconds === 'number' ? maybeTs.nanoseconds : 0;
      return maybeTs.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

/**
 * Spark lazy expiry computation (docs/workflows.md §4):
 * Never writes `expired` to Firestore; derives EXPIRED on read whenever `now > expiresAt`.
 */
export function computeEffectiveOrderStatus(
  order: Pick<OrderDoc, 'status' | 'expiresAt'>,
  nowMs: number = Date.now()
): OrderStatus {
  if (order.status !== OrderStatus.PENDING) {
    return order.status;
  }
  const expiresMs = toMillisSafe(order.expiresAt);
  if (expiresMs !== null && nowMs > expiresMs) {
    return OrderStatus.EXPIRED;
  }
  return OrderStatus.PENDING;
}

export function isFinalOrderStatus(status: OrderStatus): boolean {
  return (
    status === OrderStatus.COMPLETED ||
    status === OrderStatus.REJECTED ||
    status === OrderStatus.CANCELLED ||
    status === OrderStatus.EXPIRED
  );
}

export function isTerminalAlertStatus(status: OrderStatus): boolean {
  return (
    status === OrderStatus.REJECTED ||
    status === OrderStatus.CANCELLED ||
    status === OrderStatus.EXPIRED
  );
}

/**
 * Customer Cancel is available only while stored status is `pending`
 * and `now <= expiresAt` (Firestore Rules independently enforce `request.time <= prev.expiresAt`).
 */
export function canCustomerCancelOrder(
  order: Pick<OrderDoc, 'status' | 'expiresAt'>,
  nowMs: number = Date.now()
): boolean {
  if (order.status !== OrderStatus.PENDING) return false;
  const expiresMs = toMillisSafe(order.expiresAt);
  if (expiresMs === null) return false;
  return nowMs <= expiresMs;
}

export function formatCountdownRemaining(expiresAt: unknown, nowMs: number = Date.now()): string | null {
  const expiresMs = toMillisSafe(expiresAt);
  if (expiresMs === null) return null;
  const remainingSec = Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getOrderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case OrderStatus.PENDING:
      return 'Pending';
    case OrderStatus.ACCEPTED:
      return 'Preparing';
    case OrderStatus.READY:
      return 'Ready';
    case OrderStatus.OUT_FOR_DELIVERY:
      return 'On the way';
    case OrderStatus.COMPLETED:
      return 'Completed';
    case OrderStatus.REJECTED:
      return 'Rejected';
    case OrderStatus.CANCELLED:
      return 'Cancelled';
    case OrderStatus.EXPIRED:
      return 'Expired';
    default:
      return 'Pending';
  }
}

export function getOrderStatusHeadline(status: OrderStatus, type: OrderType): string {
  switch (status) {
    case OrderStatus.PENDING:
      return 'Waiting for the restaurant to accept.';
    case OrderStatus.ACCEPTED:
      return 'Your order is being prepared.';
    case OrderStatus.READY:
      return 'Your order is ready for pickup.';
    case OrderStatus.OUT_FOR_DELIVERY:
      return 'Your order is on the way.';
    case OrderStatus.COMPLETED:
      return type === OrderType.DELIVERY ? 'Order delivered.' : 'Order completed.';
    case OrderStatus.REJECTED:
      return 'Order rejected by the restaurant.';
    case OrderStatus.CANCELLED:
      return 'This order was cancelled.';
    case OrderStatus.EXPIRED:
      return 'This order expired before acceptance.';
    default:
      return 'Waiting for the restaurant to accept.';
  }
}

export function getOrderStatusDescription(status: OrderStatus, type: OrderType): string {
  switch (status) {
    case OrderStatus.PENDING:
      return 'It is not confirmed until the restaurant accepts it. You can cancel while it is still Pending.';
    case OrderStatus.ACCEPTED:
      return 'The restaurant has accepted your order and started preparing it.';
    case OrderStatus.READY:
      return 'Head to the restaurant counter to pick up your order and complete payment.';
    case OrderStatus.OUT_FOR_DELIVERY:
      return 'The restaurant has dispatched your order. Please keep your phone nearby.';
    case OrderStatus.COMPLETED:
      return type === OrderType.DELIVERY
        ? 'Your delivery order has been handed over. Thank you for ordering.'
        : 'Your takeaway order has been picked up. Thank you for ordering.';
    case OrderStatus.REJECTED:
      return 'The restaurant was unable to accept this order. Please call them if you have questions.';
    case OrderStatus.CANCELLED:
      return 'This order is no longer active. You will not be charged.';
    case OrderStatus.EXPIRED:
      return 'No response was received before the acceptance deadline. Please call the restaurant or place a new order.';
    default:
      return '';
  }
}

export function getOrderStatusBadgeClasses(status: OrderStatus): string {
  switch (status) {
    case OrderStatus.PENDING:
      return 'bg-amber-950/70 text-amber-300 border border-amber-400/30';
    case OrderStatus.ACCEPTED:
    case OrderStatus.READY:
    case OrderStatus.OUT_FOR_DELIVERY:
    case OrderStatus.COMPLETED:
      return 'bg-menu-lime/15 text-menu-lime border border-menu-lime/35';
    case OrderStatus.REJECTED:
    case OrderStatus.CANCELLED:
      return 'bg-red-950/60 text-red-200 border border-red-400/35';
    case OrderStatus.EXPIRED:
      return 'bg-amber-950/70 text-amber-200 border border-amber-400/40';
    default:
      return 'bg-menu-card text-menu-muted border border-menu-border';
  }
}

export function sanitizeCancelReason(raw: string): string | null {
  const trimmed = raw.trim().slice(0, MAX_CANCEL_REASON_LENGTH);
  return trimmed.length > 0 ? trimmed : null;
}

export function getLatestStatusReason(
  statusHistory: OrderStatusHistoryEntry[] | undefined,
  effectiveStatus: OrderStatus
): string | null {
  if (Array.isArray(statusHistory)) {
    for (let i = statusHistory.length - 1; i >= 0; i -= 1) {
      const entry = statusHistory[i];
      if (!entry) continue;
      if (
        (entry.to === effectiveStatus || effectiveStatus === OrderStatus.EXPIRED) &&
        typeof entry.reason === 'string' &&
        entry.reason.trim().length > 0
      ) {
        return entry.reason.trim();
      }
    }
  }
  if (effectiveStatus === OrderStatus.EXPIRED) {
    return 'The restaurant did not respond before the acceptance deadline.';
  }
  return null;
}

export function formatShortOrderRef(orderId: string): string {
  return orderId.replace(/^ord_/, '').slice(0, 8).toUpperCase();
}
