import { roundCurrency } from './cart';
import {
  OrderStatus,
  type MenuItemAddon,
  type MenuItemDoc,
  type OrderDoc,
  type OrderItemSnapshot,
} from './models';
import { toMillisSafe } from './orderStatus';

export const EXTEND_DEADLINE_MS = 10 * 60 * 1000; // +10 minutes (single-use per order)
export const MAX_UNAVAILABLE_REASON_LENGTH = 200;
export const MAX_ORDER_ITEMS_CAP = 10; // Matches firestore.rules areAllOrderItemsValid
export const DUPLICATE_CART_WINDOW_MS = 5 * 60 * 1000; // 5-minute client-side window
export const LAST_ORDER_STORAGE_PREFIX = 'op_last_order_v1:';

export function sanitizeUnavailableReason(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_UNAVAILABLE_REASON_LENGTH);
}

export function hasOrderBeenModified(
  order: Pick<OrderDoc, 'originalItems' | 'originalSubtotal' | 'originalTotal'>
): boolean {
  return (
    Array.isArray(order.originalItems) &&
    typeof order.originalSubtotal === 'number' &&
    typeof order.originalTotal === 'number'
  );
}

export function canExtendOrderDeadline(
  order: Pick<OrderDoc, 'status' | 'expiresAt' | 'extendedOnce'>,
  nowMs: number = Date.now()
): { allowed: boolean; error?: string; code?: 'not_pending' | 'expired' | 'already_extended' } {
  if (order.status !== OrderStatus.PENDING) {
    return {
      allowed: false,
      code: 'not_pending',
      error: 'Only pending orders can have their deadline extended.',
    };
  }
  if (order.extendedOnce === true) {
    return {
      allowed: false,
      code: 'already_extended',
      error: 'Deadline was already extended once (+10 min).',
    };
  }
  const expiresMs = toMillisSafe(order.expiresAt);
  if (expiresMs !== null && nowMs > expiresMs) {
    return {
      allowed: false,
      code: 'expired',
      error: 'This order deadline has already expired and cannot be extended.',
    };
  }
  return { allowed: true };
}

export function canModifyOrderItems(
  order: Pick<OrderDoc, 'status' | 'expiresAt'>,
  nowMs: number = Date.now()
): { allowed: boolean; error?: string; code?: 'invalid_status' | 'expired' } {
  if (order.status === OrderStatus.ACCEPTED) {
    return { allowed: true };
  }
  if (order.status === OrderStatus.PENDING) {
    const expiresMs = toMillisSafe(order.expiresAt);
    if (expiresMs !== null && nowMs > expiresMs) {
      return {
        allowed: false,
        code: 'expired',
        error: 'This order deadline has expired and items cannot be updated.',
      };
    }
    return { allowed: true };
  }
  return {
    allowed: false,
    code: 'invalid_status',
    error: 'Items can only be updated while an order is pending or preparing.',
  };
}

export function computeExtendedExpiresAtMs(expiresAt: unknown): number | null {
  const prevMs = toMillisSafe(expiresAt);
  if (prevMs === null) return null;
  return prevMs + EXTEND_DEADLINE_MS;
}

export function normalizeOrderItemSnapshot(item: OrderItemSnapshot): OrderItemSnapshot {
  const quantity = Math.max(1, Math.min(20, Math.round(Number(item.quantity) || 1)));
  const unitPrice = roundCurrency(Math.max(0, Number(item.unitPrice) || 0));
  const addons = Array.isArray(item.addons)
    ? item.addons.slice(0, 20).map((addon) => ({
        label: String(addon.label ?? '').trim().slice(0, 80),
        price: roundCurrency(Math.max(0, Number(addon.price) || 0)),
      }))
    : [];
  const lineTotal = roundCurrency(unitPrice * quantity);
  return {
    itemId: String(item.itemId ?? '').trim().slice(0, 128),
    name: String(item.name ?? '').trim().slice(0, 200),
    sizeLabel:
      item.sizeLabel === null || item.sizeLabel === undefined || String(item.sizeLabel).trim() === ''
        ? null
        : String(item.sizeLabel).trim().slice(0, 100),
    addons,
    unitPrice,
    quantity,
    note: String(item.note ?? '').trim().slice(0, 200),
    lineTotal,
  };
}

export function recomputeOrderTotals(
  items: readonly OrderItemSnapshot[],
  deliveryFee: number
): { subtotal: number; deliveryFee: number; total: number } {
  const safeFee = roundCurrency(Math.max(0, Number(deliveryFee) || 0));
  const subtotal = roundCurrency(
    items.reduce((sum, item) => sum + roundCurrency(item.unitPrice * item.quantity), 0)
  );
  const total = roundCurrency(subtotal + safeFee);
  return { subtotal, deliveryFee: safeFee, total };
}

export function buildReplacementItemSnapshot(
  menuItem: Pick<MenuItemDoc, 'id' | 'name' | 'price' | 'sizes' | 'addons'>,
  options: {
    sizeLabel: string | null;
    addons: readonly MenuItemAddon[];
    quantity: number;
    note?: string;
  }
): OrderItemSnapshot {
  const matchedSize =
    options.sizeLabel && menuItem.sizes.length > 0
      ? menuItem.sizes.find((s) => s.label === options.sizeLabel) ?? null
      : null;
  const basePrice = matchedSize ? matchedSize.price : menuItem.price;
  const addonsTotal = options.addons.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
  const unitPrice = roundCurrency(Math.max(0, basePrice + addonsTotal));
  const quantity = Math.max(1, Math.min(20, Math.round(Number(options.quantity) || 1)));
  return normalizeOrderItemSnapshot({
    itemId: menuItem.id,
    name: menuItem.name,
    sizeLabel: matchedSize ? matchedSize.label : null,
    addons: options.addons.map((a) => ({ label: a.label, price: a.price })),
    unitPrice,
    quantity,
    note: options.note ?? '',
    lineTotal: roundCurrency(unitPrice * quantity),
  });
}

export type ItemEditResult =
  | { ok: true; items: OrderItemSnapshot[] }
  | { ok: false; error: string; emptyOrder?: boolean };

export function applyItemReplace(
  items: readonly OrderItemSnapshot[],
  targetIndex: number,
  replacementItem: OrderItemSnapshot
): ItemEditResult {
  if (targetIndex < 0 || targetIndex >= items.length) {
    return { ok: false, error: 'Select a valid item to replace.' };
  }
  const next = items.map((item, idx) =>
    idx === targetIndex ? normalizeOrderItemSnapshot(replacementItem) : normalizeOrderItemSnapshot(item)
  );
  if (next.length < 1 || next.length > MAX_ORDER_ITEMS_CAP) {
    return {
      ok: false,
      error: `Orders must contain between 1 and ${MAX_ORDER_ITEMS_CAP} items.`,
    };
  }
  return { ok: true, items: next };
}

export function applyItemRemove(
  items: readonly OrderItemSnapshot[],
  targetIndices: readonly number[]
): ItemEditResult {
  const removeSet = new Set(targetIndices.filter((i) => i >= 0 && i < items.length));
  if (removeSet.size === 0) {
    return { ok: false, error: 'Select at least one unavailable item to remove.' };
  }
  const next = items
    .filter((_, idx) => !removeSet.has(idx))
    .map((item) => normalizeOrderItemSnapshot(item));
  if (next.length === 0) {
    return {
      ok: false,
      emptyOrder: true,
      error: 'Remove all items would leave an empty order. Use Cancel order with a reason instead.',
    };
  }
  return { ok: true, items: next };
}

export function buildItemChangeReason(summary: string): string {
  const clean = sanitizeUnavailableReason(summary);
  if (clean.length >= 1) return clean;
  return 'Items updated after customer confirmation.';
}

export function buildCouldNotReachReason(itemNames: readonly string[]): string {
  const cleanNames = itemNames
    .map((n) => n.trim())
    .filter((n) => n.length > 0);
  const label = cleanNames.length > 0 ? cleanNames.join(', ') : 'item(s)';
  return sanitizeUnavailableReason(
    `Could not reach customer about unavailable ${label}. Nothing is substituted.`
  );
}

/**
 * Option A write-once audit contract for `original*` fields:
 * - On the FIRST item-unavailable edit (no `originalItems` on the order yet),
 *   writes `originalItems`, `originalSubtotal`, and `originalTotal` equal to
 *   the order's current `items`, `subtotal`, and `total`.
 * - On EVERY SUBSEQUENT edit, omits them so `tx.update(...)` preserves the
 *   existing write-once snapshot untouched (matching firestore.rules).
 */
export function buildOriginalSnapshotFields(
  order: Pick<
    OrderDoc,
    'items' | 'subtotal' | 'total' | 'originalItems' | 'originalSubtotal' | 'originalTotal'
  >
): {
  isFirstEdit: boolean;
  fields: {
    originalItems?: OrderItemSnapshot[];
    originalSubtotal?: number;
    originalTotal?: number;
  };
} {
  if (hasOrderBeenModified(order)) {
    return { isFirstEdit: false, fields: {} };
  }
  return {
    isFirstEdit: true,
    fields: {
      originalItems: order.items.map((item) => ({
        ...item,
        addons: item.addons.map((a) => ({ label: a.label, price: a.price })),
      })),
      originalSubtotal: order.subtotal,
      originalTotal: order.total,
    },
  };
}

export function getExtensionReason(customReason?: string): string {
  const clean = customReason ? sanitizeUnavailableReason(customReason) : '';
  return clean || 'Extended +10 min while reaching customer about an unavailable item.';
}
