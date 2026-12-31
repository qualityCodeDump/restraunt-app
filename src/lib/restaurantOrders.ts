import {
  OrderStatus,
  OrderType,
  PaymentStatus,
  type OrderDoc,
} from './models';
import { computeEffectiveOrderStatus, toMillisSafe } from './orderStatus';

export const RESTAURANT_ACTIVE_LIMIT = 50;
export const RESTAURANT_HISTORY_PAGE_SIZE = 20;
export const HEARTBEAT_INTERVAL_MS = 60_000;
export const ALERT_REPEAT_INTERVAL_MS = 8_000;
export const MAX_STAFF_REASON_LENGTH = 200;

export const RESTAURANT_HISTORY_STATUS_FILTERS = [
  { key: 'all', label: 'All' },
  { key: OrderStatus.COMPLETED, label: 'Completed' },
  { key: OrderStatus.REJECTED, label: 'Rejected' },
  { key: OrderStatus.CANCELLED, label: 'Cancelled' },
] as const;

export type RestaurantHistoryFilter =
  (typeof RESTAURANT_HISTORY_STATUS_FILTERS)[number]['key'];

export interface TransitionRuleResult {
  allowed: boolean;
  requiresReason: boolean;
  requiresPaymentStatus: boolean;
  allowsOptionalPaymentStatus: boolean;
  error?: string;
}

/**
 * Pure mirror of `isValidRestaurantOrderUpdate` in `firestore.rules`.
 * Validates exhaustive allowed status transitions for owner/staff actions.
 */
export function evaluateRestaurantTransition(
  order: Pick<OrderDoc, 'status' | 'type' | 'expiresAt'>,
  targetStatus: OrderStatus,
  options?: {
    reason?: string;
    paymentStatus?: PaymentStatus;
    nowMs?: number;
  }
): TransitionRuleResult {
  const nowMs = options?.nowMs ?? Date.now();
  const prevStatus = order.status;
  const trimmedReason = (options?.reason ?? '').trim();
  const payment = options?.paymentStatus;

  const deny = (error: string): TransitionRuleResult => ({
    allowed: false,
    requiresReason: false,
    requiresPaymentStatus: false,
    allowsOptionalPaymentStatus: false,
    error,
  });

  if (prevStatus === OrderStatus.PENDING && targetStatus === OrderStatus.ACCEPTED) {
    const expiresMs = toMillisSafe(order.expiresAt);
    if (expiresMs !== null && nowMs > expiresMs) {
      return deny('Acceptance deadline has passed. This order is Expired.');
    }
    return {
      allowed: true,
      requiresReason: false,
      requiresPaymentStatus: false,
      allowsOptionalPaymentStatus: false,
    };
  }

  if (prevStatus === OrderStatus.PENDING && targetStatus === OrderStatus.REJECTED) {
    if (trimmedReason.length < 1 || trimmedReason.length > MAX_STAFF_REASON_LENGTH) {
      return deny('A rejection reason (1–200 characters) is required.');
    }
    return {
      allowed: true,
      requiresReason: true,
      requiresPaymentStatus: false,
      allowsOptionalPaymentStatus: false,
    };
  }

  if (prevStatus === OrderStatus.PENDING && targetStatus === OrderStatus.CANCELLED) {
    if (trimmedReason.length < 1 || trimmedReason.length > MAX_STAFF_REASON_LENGTH) {
      return deny('A cancellation reason (1–200 characters) is required.');
    }
    return {
      allowed: true,
      requiresReason: true,
      requiresPaymentStatus: false,
      allowsOptionalPaymentStatus: false,
    };
  }

  if (prevStatus === OrderStatus.ACCEPTED && targetStatus === OrderStatus.READY) {
    if (order.type !== OrderType.TAKEAWAY) {
      return deny('Only takeaway orders can be marked Ready.');
    }
    return {
      allowed: true,
      requiresReason: false,
      requiresPaymentStatus: false,
      allowsOptionalPaymentStatus: false,
    };
  }

  if (prevStatus === OrderStatus.ACCEPTED && targetStatus === OrderStatus.OUT_FOR_DELIVERY) {
    if (order.type !== OrderType.DELIVERY) {
      return deny('Only delivery orders can be marked Out for delivery.');
    }
    return {
      allowed: true,
      requiresReason: false,
      requiresPaymentStatus: false,
      allowsOptionalPaymentStatus: false,
    };
  }

  if (
    targetStatus === OrderStatus.COMPLETED &&
    ((prevStatus === OrderStatus.READY && order.type === OrderType.TAKEAWAY) ||
      (prevStatus === OrderStatus.OUT_FOR_DELIVERY && order.type === OrderType.DELIVERY))
  ) {
    if (payment !== PaymentStatus.COLLECTED && payment !== PaymentStatus.NOT_COLLECTED) {
      return deny('Select whether cash was collected or not collected.');
    }
    return {
      allowed: true,
      requiresReason: false,
      requiresPaymentStatus: true,
      allowsOptionalPaymentStatus: true,
    };
  }

  if (
    targetStatus === OrderStatus.CANCELLED &&
    (prevStatus === OrderStatus.ACCEPTED ||
      prevStatus === OrderStatus.READY ||
      prevStatus === OrderStatus.OUT_FOR_DELIVERY)
  ) {
    if (trimmedReason.length < 1 || trimmedReason.length > MAX_STAFF_REASON_LENGTH) {
      return deny('A cancellation reason (1–200 characters) is required.');
    }
    if (
      payment !== undefined &&
      payment !== PaymentStatus.COLLECTED &&
      payment !== PaymentStatus.NOT_COLLECTED
    ) {
      return deny('Invalid payment status.');
    }
    return {
      allowed: true,
      requiresReason: true,
      requiresPaymentStatus: false,
      allowsOptionalPaymentStatus: true,
    };
  }

  return deny(`Invalid transition from ${prevStatus} to ${targetStatus}.`);
}

export interface GroupedRestaurantOrders {
  pendingActive: OrderDoc[];
  pendingExpired: OrderDoc[];
  preparing: OrderDoc[];
  ready: OrderDoc[];
  outForDelivery: OrderDoc[];
}

/**
 * Splits active orders into actionable pending (sorted earliest deadline first),
 * lazily expired pending (never persisted as `expired`), and fulfilment columns.
 */
export function groupRestaurantOrders(
  orders: OrderDoc[],
  nowMs: number = Date.now()
): GroupedRestaurantOrders {
  const pendingActive: OrderDoc[] = [];
  const pendingExpired: OrderDoc[] = [];
  const preparing: OrderDoc[] = [];
  const ready: OrderDoc[] = [];
  const outForDelivery: OrderDoc[] = [];

  for (const order of orders) {
    const effective = computeEffectiveOrderStatus(order, nowMs);
    if (effective === OrderStatus.PENDING) {
      pendingActive.push(order);
    } else if (effective === OrderStatus.EXPIRED && order.status === OrderStatus.PENDING) {
      pendingExpired.push(order);
    } else if (effective === OrderStatus.ACCEPTED) {
      preparing.push(order);
    } else if (effective === OrderStatus.READY) {
      ready.push(order);
    } else if (effective === OrderStatus.OUT_FOR_DELIVERY) {
      outForDelivery.push(order);
    }
  }

  pendingActive.sort((a, b) => {
    const expA = toMillisSafe(a.expiresAt) ?? Number.MAX_SAFE_INTEGER;
    const expB = toMillisSafe(b.expiresAt) ?? Number.MAX_SAFE_INTEGER;
    return expA - expB;
  });

  const byCreatedDesc = (a: OrderDoc, b: OrderDoc) =>
    (toMillisSafe(b.createdAt) ?? 0) - (toMillisSafe(a.createdAt) ?? 0);

  pendingExpired.sort(byCreatedDesc);
  preparing.sort(byCreatedDesc);
  ready.sort(byCreatedDesc);
  outForDelivery.sort(byCreatedDesc);

  return {
    pendingActive,
    pendingExpired,
    preparing,
    ready,
    outForDelivery,
  };
}

export function getNextFulfilmentAction(
  order: Pick<OrderDoc, 'status' | 'type'>
): { label: string; targetStatus: OrderStatus; requiresPayment: boolean } | null {
  if (order.status === OrderStatus.ACCEPTED) {
    return order.type === OrderType.DELIVERY
      ? {
          label: 'Out for delivery',
          targetStatus: OrderStatus.OUT_FOR_DELIVERY,
          requiresPayment: false,
        }
      : {
          label: 'Mark Ready',
          targetStatus: OrderStatus.READY,
          requiresPayment: false,
        };
  }
  if (order.status === OrderStatus.READY && order.type === OrderType.TAKEAWAY) {
    return {
      label: 'Mark Picked up',
      targetStatus: OrderStatus.COMPLETED,
      requiresPayment: true,
    };
  }
  if (order.status === OrderStatus.OUT_FOR_DELIVERY && order.type === OrderType.DELIVERY) {
    return {
      label: 'Mark Delivered',
      targetStatus: OrderStatus.COMPLETED,
      requiresPayment: true,
    };
  }
  return null;
}

export function sanitizeStaffReason(raw: string): string {
  return raw.trim().slice(0, MAX_STAFF_REASON_LENGTH);
}
