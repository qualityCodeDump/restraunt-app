import { evaluateRestaurantAvailability, type AvailabilityResult } from './hours';
import type {
  MenuItemAddon,
  MenuItemDoc,
  OrderItemSnapshot,
  RestaurantDoc,
} from './models';

export const CART_STORAGE_PREFIX = 'op_cart_v1:';
export const CART_VERSION = 1;
export const MAX_ITEM_QUANTITY = 20;
export const MAX_NOTE_LENGTH = 200;

/** Minimal Storage interface so cart helpers can be unit-tested cleanly without a browser. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Device-local cart line item shaped to map cleanly to M4 OrderItemSnapshot.
 */
export interface CartLineItem extends OrderItemSnapshot {
  lineId: string;
}

export interface CartContainer {
  version: typeof CART_VERSION;
  restaurantId: string;
  slug: string;
  updatedAt: string;
  items: CartLineItem[];
}

export interface CartItemInput {
  item: MenuItemDoc;
  sizeLabel: string | null;
  addons: MenuItemAddon[];
  quantity: number;
  note?: string;
}

export type CartIssueType =
  | 'removed_or_hidden'
  | 'sold_out'
  | 'option_removed'
  | 'price_changed';

export interface CartLineRevalidation {
  lineId: string;
  itemId: string;
  issue: CartIssueType | null;
  message?: string;
  oldUnitPrice?: number;
  newUnitPrice?: number;
  oldLineTotal?: number;
  newLineTotal?: number;
  updatedName?: string;
}

export interface CartRevalidationResult {
  checkedAt: Date;
  availability: AvailabilityResult;
  orderingBlocked: boolean;
  lineResults: CartLineRevalidation[];
  hasHardBlocker: boolean;
  hasPriceChange: boolean;
  oldSubtotal: number;
  newSubtotal: number;
  updatedItems: CartLineItem[];
}

export function getCartStorageKey(restaurantId: string): string {
  return `${CART_STORAGE_PREFIX}${restaurantId}`;
}

export function roundCurrency(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function normalizeAddons(addons: readonly MenuItemAddon[]): MenuItemAddon[] {
  return [...addons]
    .map((addon) => ({
      label: String(addon.label).trim(),
      price: roundCurrency(Number(addon.price)),
    }))
    .filter((addon) => addon.label.length > 0)
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

export function normalizeNote(note: string | undefined): string {
  if (!note) return '';
  return note.trim().slice(0, MAX_NOTE_LENGTH);
}

export function clampQuantity(quantity: number): number {
  if (!Number.isFinite(quantity)) return 1;
  return Math.min(MAX_ITEM_QUANTITY, Math.max(1, Math.floor(quantity)));
}

export function computeLineSignature(
  itemId: string,
  sizeLabel: string | null,
  addons: readonly MenuItemAddon[],
  note: string
): string {
  const sortedLabels = normalizeAddons(addons).map((a) => a.label);
  return JSON.stringify({
    itemId,
    sizeLabel: sizeLabel ?? null,
    addons: sortedLabels,
    note: normalizeNote(note),
  });
}

export function computeUnitPrice(
  basePrice: number,
  sizePrice: number | null,
  addons: readonly MenuItemAddon[]
): number {
  const selectedBase = sizePrice !== null ? Number(sizePrice) : Number(basePrice);
  const addonSum = addons.reduce((acc, addon) => acc + Number(addon.price), 0);
  return roundCurrency(selectedBase + addonSum);
}

export function computeCartSubtotal(items: readonly CartLineItem[]): number {
  return roundCurrency(items.reduce((sum, item) => sum + item.lineTotal, 0));
}

export function computeCartItemCount(items: readonly CartLineItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export function createEmptyCart(restaurantId: string, slug: string): CartContainer {
  return {
    version: CART_VERSION,
    restaurantId,
    slug,
    updatedAt: new Date().toISOString(),
    items: [],
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function createLineId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `line_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeStoredLine(raw: unknown): CartLineItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const itemId = typeof record.itemId === 'string' && record.itemId.trim() ? record.itemId.trim() : '';
  const name = typeof record.name === 'string' ? record.name : '';
  if (!itemId || !name) return null;

  const lineId =
    typeof record.lineId === 'string' && record.lineId.trim() ? record.lineId.trim() : createLineId();
  const sizeLabel =
    typeof record.sizeLabel === 'string' && record.sizeLabel.trim()
      ? record.sizeLabel.trim()
      : null;
  const addons = Array.isArray(record.addons)
    ? normalizeAddons(record.addons as MenuItemAddon[])
    : [];
  const unitPrice = roundCurrency(Number(record.unitPrice));
  const quantity = clampQuantity(Number(record.quantity));
  const note = normalizeNote(typeof record.note === 'string' ? record.note : '');
  const lineTotal = roundCurrency(unitPrice * quantity);

  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;

  return {
    lineId,
    itemId,
    name,
    sizeLabel,
    addons,
    unitPrice,
    quantity,
    note,
    lineTotal,
  };
}

export function loadCart(
  restaurantId: string,
  slug: string,
  storage: StorageLike | null = getDefaultStorage()
): CartContainer {
  const empty = createEmptyCart(restaurantId, slug);
  if (!storage || !restaurantId) return empty;

  try {
    const raw = storage.getItem(getCartStorageKey(restaurantId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<CartContainer>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== CART_VERSION ||
      parsed.restaurantId !== restaurantId ||
      !Array.isArray(parsed.items)
    ) {
      return empty;
    }

    const items = parsed.items
      .map(sanitizeStoredLine)
      .filter((item): item is CartLineItem => item !== null);

    return {
      version: CART_VERSION,
      restaurantId,
      slug: typeof parsed.slug === 'string' && parsed.slug ? parsed.slug : slug,
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      items,
    };
  } catch {
    return empty;
  }
}

export function saveCart(
  cart: CartContainer,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage || !cart.restaurantId) return;
  try {
    const key = getCartStorageKey(cart.restaurantId);
    if (cart.items.length === 0) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify(cart));
  } catch {
    // Ignore storage quota or restricted webview write failures gracefully.
  }
}

export function clearCartStorage(
  restaurantId: string,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage || !restaurantId) return;
  try {
    storage.removeItem(getCartStorageKey(restaurantId));
  } catch {
    // Ignore storage errors gracefully.
  }
}

function buildValidatedLine(input: CartItemInput, existingLineId?: string): CartLineItem {
  const { item, sizeLabel, addons, quantity, note } = input;
  if (item.soldOut) {
    throw new Error(`${item.name} is sold out and cannot be added.`);
  }

  let selectedSizeLabel: string | null = null;
  let selectedSizePrice: number | null = null;

  if (item.sizes.length > 0) {
    if (!sizeLabel || !sizeLabel.trim()) {
      throw new Error(`Please select a size for ${item.name}.`);
    }
    const matchedSize = item.sizes.find((s) => s.label === sizeLabel.trim());
    if (!matchedSize) {
      throw new Error(`Selected size "${sizeLabel}" is unavailable for ${item.name}.`);
    }
    selectedSizeLabel = matchedSize.label;
    selectedSizePrice = matchedSize.price;
  }

  const matchedAddons: MenuItemAddon[] = [];
  for (const requested of addons) {
    const found = item.addons.find((a) => a.label === requested.label);
    if (!found) {
      throw new Error(`Selected add-on "${requested.label}" is unavailable for ${item.name}.`);
    }
    if (!matchedAddons.some((a) => a.label === found.label)) {
      matchedAddons.push({ label: found.label, price: roundCurrency(found.price) });
    }
  }

  const normalizedAddons = normalizeAddons(matchedAddons);
  const normalizedNote = normalizeNote(note);
  const clampedQty = clampQuantity(quantity);
  const unitPrice = computeUnitPrice(item.price, selectedSizePrice, normalizedAddons);
  const lineTotal = roundCurrency(unitPrice * clampedQty);

  return {
    lineId: existingLineId ?? createLineId(),
    itemId: item.id,
    name: item.name,
    sizeLabel: selectedSizeLabel,
    addons: normalizedAddons,
    unitPrice,
    quantity: clampedQty,
    note: normalizedNote,
    lineTotal,
  };
}

/**
 * Adds a line item to the cart. Merges identical itemId + sizeLabel + sorted addons + note
 * into one line with quantity capped at MAX_ITEM_QUANTITY (20).
 */
export function addOrMergeCartItem(cart: CartContainer, input: CartItemInput): CartContainer {
  const newLine = buildValidatedLine(input);
  const targetSig = computeLineSignature(
    newLine.itemId,
    newLine.sizeLabel,
    newLine.addons,
    newLine.note
  );

  const existingIndex = cart.items.findIndex(
    (line) =>
      computeLineSignature(line.itemId, line.sizeLabel, line.addons, line.note) === targetSig
  );

  const nextItems = [...cart.items];
  if (existingIndex >= 0) {
    const existing = nextItems[existingIndex];
    const mergedQty = Math.min(MAX_ITEM_QUANTITY, existing.quantity + newLine.quantity);
    nextItems[existingIndex] = {
      ...existing,
      name: newLine.name,
      unitPrice: newLine.unitPrice,
      addons: newLine.addons,
      quantity: mergedQty,
      lineTotal: roundCurrency(newLine.unitPrice * mergedQty),
    };
  } else {
    nextItems.push(newLine);
  }

  return {
    ...cart,
    updatedAt: new Date().toISOString(),
    items: nextItems,
  };
}

export function updateCartItemOptions(
  cart: CartContainer,
  lineId: string,
  input: CartItemInput
): CartContainer {
  const updatedLine = buildValidatedLine(input, lineId);
  const targetSig = computeLineSignature(
    updatedLine.itemId,
    updatedLine.sizeLabel,
    updatedLine.addons,
    updatedLine.note
  );

  const nextItems: CartLineItem[] = [];
  let mergedIntoExisting = false;

  for (const existing of cart.items) {
    if (existing.lineId === lineId) continue;
    const sig = computeLineSignature(
      existing.itemId,
      existing.sizeLabel,
      existing.addons,
      existing.note
    );
    if (sig === targetSig && !mergedIntoExisting) {
      const mergedQty = Math.min(MAX_ITEM_QUANTITY, existing.quantity + updatedLine.quantity);
      nextItems.push({
        ...existing,
        name: updatedLine.name,
        unitPrice: updatedLine.unitPrice,
        addons: updatedLine.addons,
        quantity: mergedQty,
        lineTotal: roundCurrency(updatedLine.unitPrice * mergedQty),
      });
      mergedIntoExisting = true;
    } else {
      nextItems.push(existing);
    }
  }

  if (!mergedIntoExisting) {
    const originalIndex = cart.items.findIndex((item) => item.lineId === lineId);
    const insertIndex = originalIndex >= 0 ? Math.min(originalIndex, nextItems.length) : nextItems.length;
    nextItems.splice(insertIndex, 0, updatedLine);
  }

  return {
    ...cart,
    updatedAt: new Date().toISOString(),
    items: nextItems,
  };
}

export function updateCartItemQuantity(
  cart: CartContainer,
  lineId: string,
  nextQuantity: number
): CartContainer {
  if (nextQuantity <= 0) {
    return removeCartItem(cart, lineId);
  }

  const clamped = clampQuantity(nextQuantity);
  const nextItems = cart.items.map((line) =>
    line.lineId === lineId
      ? {
          ...line,
          quantity: clamped,
          lineTotal: roundCurrency(line.unitPrice * clamped),
        }
      : line
  );

  return {
    ...cart,
    updatedAt: new Date().toISOString(),
    items: nextItems,
  };
}

export function removeCartItem(cart: CartContainer, lineId: string): CartContainer {
  return {
    ...cart,
    updatedAt: new Date().toISOString(),
    items: cart.items.filter((line) => line.lineId !== lineId),
  };
}

export function clearCart(cart: CartContainer): CartContainer {
  return {
    ...cart,
    updatedAt: new Date().toISOString(),
    items: [],
  };
}

/**
 * Revalidates every cart line against freshly read Firestore restaurant + visible menu items.
 * Surfaces removed/hidden, sold-out, removed option, price change, and ordering-blocked states.
 */
export function revalidateCart(
  cart: CartContainer,
  freshRestaurant: RestaurantDoc | null,
  freshVisibleItems: readonly MenuItemDoc[],
  now: Date = new Date()
): CartRevalidationResult {
  const availability: AvailabilityResult = freshRestaurant
    ? evaluateRestaurantAvailability(freshRestaurant, now)
    : {
        canBrowse: false,
        canOrder: false,
        state: 'unavailable',
        headline: 'Restaurant unavailable',
        detail: 'This restaurant could not be verified right now. Please try again shortly.',
        todayHoursLabel: 'Unavailable',
      };

  const itemMap = new Map<string, MenuItemDoc>();
  for (const item of freshVisibleItems) {
    itemMap.set(item.id, item);
  }

  const lineResults: CartLineRevalidation[] = [];
  const updatedItems: CartLineItem[] = [];
  let hasHardBlocker = false;
  let hasPriceChange = false;

  for (const line of cart.items) {
    const fresh = itemMap.get(line.itemId);

    if (!fresh) {
      hasHardBlocker = true;
      lineResults.push({
        lineId: line.lineId,
        itemId: line.itemId,
        issue: 'removed_or_hidden',
        message: 'No longer available on the menu. Remove this item to continue.',
      });
      updatedItems.push(line);
      continue;
    }

    if (fresh.soldOut) {
      hasHardBlocker = true;
      lineResults.push({
        lineId: line.lineId,
        itemId: line.itemId,
        issue: 'sold_out',
        message: 'Sold out right now. Remove or replace this item to continue.',
        updatedName: fresh.name,
      });
      updatedItems.push({ ...line, name: fresh.name });
      continue;
    }

    let sizePrice: number | null = null;
    if (fresh.sizes.length > 0) {
      const matchedSize = line.sizeLabel
        ? fresh.sizes.find((s) => s.label === line.sizeLabel)
        : undefined;
      if (!matchedSize) {
        hasHardBlocker = true;
        lineResults.push({
          lineId: line.lineId,
          itemId: line.itemId,
          issue: 'option_removed',
          message: line.sizeLabel
            ? `Size "${line.sizeLabel}" is no longer offered. Edit or remove this item.`
            : 'This item now requires a size selection. Edit this item to continue.',
          updatedName: fresh.name,
        });
        updatedItems.push({ ...line, name: fresh.name });
        continue;
      }
      sizePrice = matchedSize.price;
    } else if (line.sizeLabel !== null) {
      hasHardBlocker = true;
      lineResults.push({
        lineId: line.lineId,
        itemId: line.itemId,
        issue: 'option_removed',
        message: `Size "${line.sizeLabel}" is no longer offered. Edit or remove this item.`,
        updatedName: fresh.name,
      });
      updatedItems.push({ ...line, name: fresh.name });
      continue;
    }

    const freshAddons: MenuItemAddon[] = [];
    let missingAddonLabel: string | null = null;
    for (const selected of line.addons) {
      const matchedAddon = fresh.addons.find((a) => a.label === selected.label);
      if (!matchedAddon) {
        missingAddonLabel = selected.label;
        break;
      }
      freshAddons.push({
        label: matchedAddon.label,
        price: roundCurrency(matchedAddon.price),
      });
    }

    if (missingAddonLabel) {
      hasHardBlocker = true;
      lineResults.push({
        lineId: line.lineId,
        itemId: line.itemId,
        issue: 'option_removed',
        message: `Add-on "${missingAddonLabel}" is no longer offered. Edit or remove this item.`,
        updatedName: fresh.name,
      });
      updatedItems.push({ ...line, name: fresh.name });
      continue;
    }

    const normalizedFreshAddons = normalizeAddons(freshAddons);
    const newUnitPrice = computeUnitPrice(fresh.price, sizePrice, normalizedFreshAddons);
    const newLineTotal = roundCurrency(newUnitPrice * line.quantity);
    const priceChanged = Math.abs(newUnitPrice - line.unitPrice) > 0.001;

    if (priceChanged) {
      hasPriceChange = true;
      lineResults.push({
        lineId: line.lineId,
        itemId: line.itemId,
        issue: 'price_changed',
        message: 'Price updated on the live menu. Confirm the new total to continue.',
        oldUnitPrice: line.unitPrice,
        newUnitPrice,
        oldLineTotal: line.lineTotal,
        newLineTotal,
        updatedName: fresh.name,
      });
    } else {
      lineResults.push({
        lineId: line.lineId,
        itemId: line.itemId,
        issue: null,
        updatedName: fresh.name,
      });
    }

    updatedItems.push({
      ...line,
      name: fresh.name,
      addons: normalizedFreshAddons,
      unitPrice: newUnitPrice,
      lineTotal: newLineTotal,
    });
  }

  return {
    checkedAt: now,
    availability,
    orderingBlocked: !availability.canOrder,
    lineResults,
    hasHardBlocker,
    hasPriceChange,
    oldSubtotal: computeCartSubtotal(cart.items),
    newSubtotal: computeCartSubtotal(updatedItems),
    updatedItems,
  };
}

/**
 * Applies revalidated unit/line prices and names after the customer explicitly acknowledges price changes.
 */
export function applyRevalidatedPrices(
  cart: CartContainer,
  result: CartRevalidationResult
): CartContainer {
  const updatedById = new Map(result.updatedItems.map((line) => [line.lineId, line]));
  return {
    ...cart,
    updatedAt: new Date().toISOString(),
    items: cart.items.map((line) => updatedById.get(line.lineId) ?? line),
  };
}

/**
 * Converts cart lines into M4 OrderItemSnapshot objects (no client-only lineId).
 */
export function toOrderItemSnapshots(items: readonly CartLineItem[]): OrderItemSnapshot[] {
  return items.map(({ lineId: _lineId, ...snapshot }) => snapshot);
}
