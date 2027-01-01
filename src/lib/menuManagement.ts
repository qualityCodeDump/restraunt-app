import type { CategoryDoc, MenuItemAddon, MenuItemDoc, MenuItemSize } from './models';

export const MAX_CATEGORY_NAME_LENGTH = 80;
export const MAX_CATEGORY_ORDER = 10_000;
export const MAX_ITEM_NAME_LENGTH = 120;
export const MAX_ITEM_DESCRIPTION_LENGTH = 500;
export const MAX_ITEM_INGREDIENTS_LENGTH = 400;
export const MAX_IMAGE_URL_LENGTH = 500;
export const MAX_MENU_PRICE = 100_000;
export const MAX_OPTION_LABEL_LENGTH = 80;
export const MAX_MENU_SIZES = 10;
export const MAX_MENU_ADDONS = 10;
export const MAX_CALORIES = 10_000;

const SAFE_RELATIVE_IMAGE_PATH = /^\/[^/\\\s][^\s]*$/;
const SAFE_HTTPS_IMAGE_URL = /^https:\/\/[^\s]+$/;
const VALID_DOC_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * Mirror of `isValidImageUrl` in `firestore.rules`.
 * Accepts ONLY empty string, single-slash relative Hosting paths (rejecting `//` and `/\`),
 * or `https://` URLs with no whitespace. Rejects `http://`, `javascript:`, `data:`, etc.
 */
export function isValidImageUrl(raw: string): boolean {
  if (raw.length > MAX_IMAGE_URL_LENGTH) return false;
  if (raw === '') return true;
  return SAFE_RELATIVE_IMAGE_PATH.test(raw) || SAFE_HTTPS_IMAGE_URL.test(raw);
}

export function isValidMenuDocId(id: string): boolean {
  return VALID_DOC_ID_PATTERN.test(id);
}

/**
 * Generates a Firestore-safe document ID slug with a short suffix to avoid collisions.
 */
export function buildMenuDocId(prefix: 'cat' | 'item', label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${slug || 'entry'}-${rand}`.slice(0, 128);
}

export interface CategoryInputDraft {
  name: string;
  order: number;
  hidden: boolean;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function validateCategoryInput(draft: CategoryInputDraft): ValidationResult<CategoryInputDraft> {
  const name = draft.name.trim();
  if (!name || name.length > MAX_CATEGORY_NAME_LENGTH) {
    return { ok: false, error: `Category name must be 1–${MAX_CATEGORY_NAME_LENGTH} characters.` };
  }
  const order = Number(draft.order);
  if (!Number.isFinite(order) || order < 0 || order > MAX_CATEGORY_ORDER) {
    return { ok: false, error: `Order must be a number between 0 and ${MAX_CATEGORY_ORDER}.` };
  }
  return {
    ok: true,
    value: {
      name,
      order: Math.round(order),
      hidden: Boolean(draft.hidden),
    },
  };
}

export interface OptionInputDraft {
  label: string;
  price: string | number;
}

function validateOptionList(
  entries: readonly OptionInputDraft[],
  maxCount: number,
  kindLabel: string
): ValidationResult<Array<{ label: string; price: number }>> {
  if (entries.length > maxCount) {
    return { ok: false, error: `You can add at most ${maxCount} ${kindLabel}.` };
  }
  const normalized: Array<{ label: string; price: number }> = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const label = entry.label.trim();
    if (!label || label.length > MAX_OPTION_LABEL_LENGTH) {
      return {
        ok: false,
        error: `${kindLabel} #${i + 1} label must be 1–${MAX_OPTION_LABEL_LENGTH} characters.`,
      };
    }
    const price = Number(entry.price);
    if (!Number.isFinite(price) || price < 0 || price > MAX_MENU_PRICE) {
      return {
        ok: false,
        error: `${kindLabel} #${i + 1} price must be between 0 and ${MAX_MENU_PRICE}.`,
      };
    }
    normalized.push({ label, price: Math.round(price * 100) / 100 });
  }
  return { ok: true, value: normalized };
}

export interface MenuItemInputDraft {
  name: string;
  categoryId: string;
  description: string;
  ingredients: string;
  price: string | number;
  imageUrl: string;
  sizes: OptionInputDraft[];
  addons: OptionInputDraft[];
  calories: string | number | null | undefined;
  visible: boolean;
  soldOut: boolean;
  deleted?: boolean;
}

export interface NormalizedMenuItemWrite {
  name: string;
  categoryId: string;
  description: string;
  ingredients: string;
  price: number;
  imageUrl: string;
  sizes: MenuItemSize[];
  addons: MenuItemAddon[];
  calories: number | null;
  visible: boolean;
  soldOut: boolean;
  deleted: boolean;
}

/**
 * Pure mirror of `isValidMenuItemDoc` in `firestore.rules`.
 * Also enforces the soft-delete invariant: `!(deleted && visible)`.
 */
export function validateMenuItemInput(
  draft: MenuItemInputDraft,
  validCategoryIds: ReadonlySet<string>
): ValidationResult<NormalizedMenuItemWrite> {
  const name = draft.name.trim();
  if (!name || name.length > MAX_ITEM_NAME_LENGTH) {
    return { ok: false, error: `Item name must be 1–${MAX_ITEM_NAME_LENGTH} characters.` };
  }

  const categoryId = draft.categoryId.trim();
  if (!isValidMenuDocId(categoryId) || !validCategoryIds.has(categoryId)) {
    return { ok: false, error: 'Choose an existing category for this item.' };
  }

  const description = draft.description.trim();
  if (description.length > MAX_ITEM_DESCRIPTION_LENGTH) {
    return {
      ok: false,
      error: `Description must be ${MAX_ITEM_DESCRIPTION_LENGTH} characters or fewer.`,
    };
  }

  const ingredients = draft.ingredients.trim();
  if (ingredients.length > MAX_ITEM_INGREDIENTS_LENGTH) {
    return {
      ok: false,
      error: `Ingredients must be ${MAX_ITEM_INGREDIENTS_LENGTH} characters or fewer.`,
    };
  }

  const price = Number(draft.price);
  if (!Number.isFinite(price) || price < 0 || price > MAX_MENU_PRICE) {
    return { ok: false, error: `Base price must be between ₹0 and ₹${MAX_MENU_PRICE}.` };
  }

  const imageUrl = draft.imageUrl.trim();
  if (!isValidImageUrl(imageUrl)) {
    return {
      ok: false,
      error:
        'Image URL must be blank, a static path starting with a single "/" (e.g. /assets/dish.jpg), or an https:// URL.',
    };
  }

  const sizesRes = validateOptionList(draft.sizes, MAX_MENU_SIZES, 'sizes');
  if (!sizesRes.ok || !sizesRes.value) {
    return { ok: false, error: sizesRes.error };
  }

  const addonsRes = validateOptionList(draft.addons, MAX_MENU_ADDONS, 'add-ons');
  if (!addonsRes.ok || !addonsRes.value) {
    return { ok: false, error: addonsRes.error };
  }

  let calories: number | null = null;
  if (draft.calories !== null && draft.calories !== undefined && String(draft.calories).trim() !== '') {
    const parsedCalories = Number(draft.calories);
    if (!Number.isFinite(parsedCalories) || parsedCalories < 0 || parsedCalories > MAX_CALORIES) {
      return { ok: false, error: `Calories must be blank or between 0 and ${MAX_CALORIES}.` };
    }
    calories = Math.round(parsedCalories);
  }

  const deleted = Boolean(draft.deleted ?? false);
  const visible = Boolean(draft.visible);
  if (deleted && visible) {
    return { ok: false, error: 'A deleted menu item cannot be visible.' };
  }

  return {
    ok: true,
    value: {
      name,
      categoryId,
      description,
      ingredients,
      price: Math.round(price * 100) / 100,
      imageUrl,
      sizes: sizesRes.value,
      addons: addonsRes.value,
      calories,
      visible,
      soldOut: Boolean(draft.soldOut),
      deleted,
    },
  };
}

/**
 * Computes two category order updates for moving an item up or down cleanly.
 * Re-normalizes sequential integers (1..N) when ties exist so order stays deterministic.
 */
export function computeCategorySwapUpdates(
  categories: readonly CategoryDoc[],
  categoryId: string,
  direction: 'up' | 'down'
): Array<{ id: string; order: number }> {
  const sorted = [...categories].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const idx = sorted.findIndex((c) => c.id === categoryId);
  if (idx < 0) return [];
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= sorted.length) return [];

  const reordered = [...sorted];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, moved);

  const updates: Array<{ id: string; order: number }> = [];
  reordered.forEach((cat, i) => {
    const nextOrder = i + 1;
    if (cat.order !== nextOrder) {
      updates.push({ id: cat.id, order: nextOrder });
    }
  });
  return updates;
}

/**
 * Defensive customer-side filter: excludes items marked `deleted: true`, `visible !== true`,
 * or belonging to a hidden/missing category so hidden categories also block checkout revalidation.
 */
export function filterPublicMenuItems(
  items: readonly MenuItemDoc[],
  visibleCategories: readonly CategoryDoc[]
): MenuItemDoc[] {
  const visibleCategoryIds = new Set(
    visibleCategories.filter((c) => !c.hidden).map((c) => c.id)
  );
  return items.filter(
    (item) =>
      item.visible === true &&
      item.deleted !== true &&
      visibleCategoryIds.has(item.categoryId)
  );
}

/**
 * Formats base price or size range in INR (e.g., `₹260` or `₹260 – ₹390`).
 */
export function formatMenuItemPriceLabel(item: Pick<MenuItemDoc, 'price' | 'sizes'>): string {
  const format = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  if (item.sizes && item.sizes.length > 0) {
    const prices = item.sizes.map((s) => s.price).filter((p) => Number.isFinite(p));
    if (prices.length > 0) {
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      return min === max ? format(min) : `${format(min)} – ${format(max)}`;
    }
  }
  return format(item.price);
}
