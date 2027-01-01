import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ImageOff,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  MAX_CALORIES,
  MAX_IMAGE_URL_LENGTH,
  MAX_ITEM_DESCRIPTION_LENGTH,
  MAX_ITEM_INGREDIENTS_LENGTH,
  MAX_ITEM_NAME_LENGTH,
  MAX_MENU_ADDONS,
  MAX_MENU_SIZES,
  isValidImageUrl,
  validateMenuItemInput,
  type NormalizedMenuItemWrite,
  type OptionInputDraft,
} from '../lib/menuManagement';
import type { CategoryDoc, MenuItemDoc } from '../lib/models';

interface MenuItemEditorModalProps {
  open: boolean;
  editingItem: MenuItemDoc | null;
  categories: CategoryDoc[];
  defaultCategoryId: string;
  isOnline: boolean;
  onClose: () => void;
  onSave: (normalized: NormalizedMenuItemWrite, existingItem: MenuItemDoc | null) => Promise<void>;
}

export function MenuItemEditorModal({
  open,
  editingItem,
  categories,
  defaultCategoryId,
  isOnline,
  onClose,
  onSave,
}: MenuItemEditorModalProps) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [price, setPrice] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imagePreviewFailed, setImagePreviewFailed] = useState(false);
  const [sizes, setSizes] = useState<OptionInputDraft[]>([]);
  const [addons, setAddons] = useState<OptionInputDraft[]>([]);
  const [calories, setCalories] = useState('');
  const [visible, setVisible] = useState(true);
  const [soldOut, setSoldOut] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    setImagePreviewFailed(false);
    if (editingItem) {
      setName(editingItem.name);
      setCategoryId(editingItem.categoryId);
      setDescription(editingItem.description ?? '');
      setIngredients(editingItem.ingredients ?? '');
      setPrice(String(editingItem.price ?? 0));
      setImageUrl(editingItem.imageUrl ?? '');
      setSizes(
        (editingItem.sizes ?? []).map((s) => ({ label: s.label, price: String(s.price) }))
      );
      setAddons(
        (editingItem.addons ?? []).map((a) => ({ label: a.label, price: String(a.price) }))
      );
      setCalories(
        editingItem.calories === null || editingItem.calories === undefined
          ? ''
          : String(editingItem.calories)
      );
      setVisible(Boolean(editingItem.visible));
      setSoldOut(Boolean(editingItem.soldOut));
    } else {
      setName('');
      setCategoryId(defaultCategoryId || categories[0]?.id || '');
      setDescription('');
      setIngredients('');
      setPrice('');
      setImageUrl('');
      setSizes([]);
      setAddons([]);
      setCalories('');
      setVisible(true);
      setSoldOut(false);
    }
  }, [open, editingItem, categories, defaultCategoryId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const trimmedImageUrl = imageUrl.trim();
  const imageFormatValid = isValidImageUrl(trimmedImageUrl);
  const canPreviewImage = trimmedImageUrl.length > 0 && imageFormatValid && !imagePreviewFailed;

  const updateOption = (
    setter: React.Dispatch<React.SetStateAction<OptionInputDraft[]>>,
    index: number,
    field: 'label' | 'price',
    val: string
  ) => {
    setter((prev) => prev.map((row, i) => (i === index ? { ...row, [field]: val } : row)));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!isOnline) {
      setError('You are offline. Reconnect before saving menu changes.');
      return;
    }

    const validCategoryIds = new Set(categories.map((c) => c.id));
    const check = validateMenuItemInput(
      {
        name,
        categoryId,
        description,
        ingredients,
        price,
        imageUrl,
        sizes,
        addons,
        calories,
        visible,
        soldOut,
        deleted: editingItem?.deleted ?? false,
      },
      validCategoryIds
    );

    if (!check.ok || !check.value) {
      setError(check.error ?? 'Check the item details and try again.');
      return;
    }

    setSaving(true);
    try {
      await onSave(check.value, editingItem);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not save menu item. Your changes are kept here — please retry.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-item-editor-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-menu-border bg-menu-panel text-menu-text shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-menu-border px-5 py-4">
          <div>
            <h2
              id="menu-item-editor-title"
              className="font-display text-lg font-semibold text-menu-text"
            >
              {editingItem ? 'Edit menu item' : 'Add menu item'}
            </h2>
            <p className="text-xs text-menu-subtle">
              Changes apply to new carts and checkouts. Placed orders are never modified.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close editor"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-menu-border bg-menu-card text-menu-muted hover:text-menu-text disabled:opacity-50 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable body */}
        <form id="menu-item-editor-form" onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-red-400/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-100"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Core details */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-xs font-medium text-menu-muted">
                Item name <span className="text-red-300">*</span>
              </span>
              <input
                type="text"
                required
                maxLength={MAX_ITEM_NAME_LENGTH}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Paneer Tikka"
                className="w-full rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-menu-muted">
                Category <span className="text-red-300">*</span>
              </span>
              <select
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5 text-sm text-menu-text focus:border-menu-lime focus:outline-none"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                    {cat.hidden ? ' (Hidden)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-menu-muted">
                Base price (₹ INR) <span className="text-red-300">*</span>
              </span>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="260"
                className="w-full rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5 font-mono text-sm tabular-nums text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </label>
          </div>

          {/* Description & Ingredients */}
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="flex justify-between text-xs font-medium text-menu-muted">
                <span>Description</span>
                <span className="font-mono text-[11px] text-menu-subtle">
                  {description.length}/{MAX_ITEM_DESCRIPTION_LENGTH}
                </span>
              </span>
              <textarea
                rows={2}
                maxLength={MAX_ITEM_DESCRIPTION_LENGTH}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short appetizing dish summary."
                className="w-full resize-none rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="flex justify-between text-xs font-medium text-menu-muted">
                <span>Ingredients</span>
                <span className="font-mono text-[11px] text-menu-subtle">
                  {ingredients.length}/{MAX_ITEM_INGREDIENTS_LENGTH}
                </span>
              </span>
              <input
                type="text"
                maxLength={MAX_ITEM_INGREDIENTS_LENGTH}
                value={ingredients}
                onChange={(e) => setIngredients(e.target.value)}
                placeholder="Paneer, yoghurt, Kashmiri chilli, capsicum"
                className="w-full rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </label>
          </div>

          {/* Image URL (static Hosting asset or HTTPS URL — zero file upload) */}
          <div className="rounded-2xl border border-menu-border bg-menu-card/60 p-4 space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-menu-muted">
                Image URL (static Hosting asset or HTTPS link)
              </span>
              <input
                type="text"
                maxLength={MAX_IMAGE_URL_LENGTH}
                value={imageUrl}
                onChange={(e) => {
                  setImageUrl(e.target.value);
                  setImagePreviewFailed(false);
                }}
                placeholder="/assets/paneer-tikka.jpg or https://..."
                className="w-full rounded-xl border border-menu-border bg-menu-panel px-3.5 py-2.5 font-mono text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </label>
            <p className="text-[11px] leading-relaxed text-menu-subtle">
              Leave blank for the default placeholder. Place static images inside{' '}
              <code className="font-mono text-menu-muted">public/assets/</code> and reference them
              as <code className="font-mono text-menu-muted">/assets/filename.jpg</code>, or enter
              an <code className="font-mono text-menu-muted">https://</code> URL. Direct browser
              uploads arrive post-demo on Blaze.
            </p>
            {trimmedImageUrl.length > 0 && !imageFormatValid && (
              <p className="text-[11px] text-red-300">
                Invalid image URL. Use a single-slash static path (no <code>//</code> or{' '}
                <code>/\</code>) or an <code>https://</code> URL without spaces.
              </p>
            )}
            {trimmedImageUrl.length > 0 && imageFormatValid && (
              <div className="flex items-center gap-3">
                {canPreviewImage ? (
                  <img
                    src={trimmedImageUrl}
                    alt="Menu item preview"
                    className="h-16 w-16 rounded-xl border border-menu-border object-cover"
                    onError={() => setImagePreviewFailed(true)}
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-950/40 text-amber-300">
                    <ImageOff className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}
                <p className="text-[11px] text-menu-muted">
                  {canPreviewImage
                    ? 'Preview loaded cleanly.'
                    : 'Could not load image preview — check the URL. Your form values are preserved.'}
                </p>
              </div>
            )}
          </div>

          {/* Sizes (max 10) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-menu-text">
                  Sizes ({sizes.length}/{MAX_MENU_SIZES})
                </p>
                <p className="text-[11px] text-menu-subtle">
                  When sizes are added, customers must pick one. Each size overrides the base price.
                </p>
              </div>
              <button
                type="button"
                disabled={sizes.length >= MAX_MENU_SIZES}
                onClick={() => setSizes((prev) => [...prev, { label: '', price: price || '0' }])}
                className="inline-flex min-h-9 items-center gap-1 rounded-full border border-menu-border bg-menu-card px-3 text-xs font-semibold text-menu-lime hover:border-menu-lime/60 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add size
              </button>
            </div>
            {sizes.map((row, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={row.label}
                  onChange={(e) => updateOption(setSizes, idx, 'label', e.target.value)}
                  placeholder="e.g. Regular (6 pcs)"
                  className="flex-1 rounded-xl border border-menu-border bg-menu-card px-3 py-2 text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={row.price}
                  onChange={(e) => updateOption(setSizes, idx, 'price', e.target.value)}
                  placeholder="₹"
                  className="w-24 rounded-xl border border-menu-border bg-menu-card px-3 py-2 font-mono text-xs tabular-nums text-menu-text focus:border-menu-lime focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={`Remove size ${idx + 1}`}
                  onClick={() => setSizes((prev) => prev.filter((_, i) => i !== idx))}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-menu-border bg-menu-card text-menu-subtle hover:border-red-400/50 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          {/* Add-ons (max 10) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-menu-text">
                  Add-ons ({addons.length}/{MAX_MENU_ADDONS})
                </p>
                <p className="text-[11px] text-menu-subtle">
                  Optional extras added on top of the selected base or size price.
                </p>
              </div>
              <button
                type="button"
                disabled={addons.length >= MAX_MENU_ADDONS}
                onClick={() => setAddons((prev) => [...prev, { label: '', price: '0' }])}
                className="inline-flex min-h-9 items-center gap-1 rounded-full border border-menu-border bg-menu-card px-3 text-xs font-semibold text-menu-lime hover:border-menu-lime/60 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add add-on
              </button>
            </div>
            {addons.map((row, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={row.label}
                  onChange={(e) => updateOption(setAddons, idx, 'label', e.target.value)}
                  placeholder="e.g. Extra Mint Chutney"
                  className="flex-1 rounded-xl border border-menu-border bg-menu-card px-3 py-2 text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={row.price}
                  onChange={(e) => updateOption(setAddons, idx, 'price', e.target.value)}
                  placeholder="₹"
                  className="w-24 rounded-xl border border-menu-border bg-menu-card px-3 py-2 font-mono text-xs tabular-nums text-menu-text focus:border-menu-lime focus:outline-none"
                />
                <button
                  type="button"
                  aria-label={`Remove add-on ${idx + 1}`}
                  onClick={() => setAddons((prev) => prev.filter((_, i) => i !== idx))}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-menu-border bg-menu-card text-menu-subtle hover:border-red-400/50 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          {/* Calories & Status flags */}
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-menu-muted">Calories (optional kcal)</span>
              <input
                type="number"
                min="0"
                max={MAX_CALORIES}
                step="1"
                value={calories}
                onChange={(e) => setCalories(e.target.value)}
                placeholder="Blank to omit"
                className="w-full rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5 font-mono text-xs tabular-nums text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5">
              <span className="text-xs font-medium text-menu-text">Visible on menu</span>
              <input
                type="checkbox"
                checked={visible}
                disabled={Boolean(editingItem?.deleted)}
                onChange={(e) => setVisible(e.target.checked)}
                className="h-4 w-4 accent-[#8CE070]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-menu-border bg-menu-card px-3.5 py-2.5">
              <span className="text-xs font-medium text-menu-text">Sold out</span>
              <input
                type="checkbox"
                checked={soldOut}
                onChange={(e) => setSoldOut(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
            </label>
          </div>
          {editingItem?.deleted && (
            <p className="text-[11px] text-amber-200">
              This item is soft-deleted. Restore it first before making it visible on the customer menu.
            </p>
          )}
        </form>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-menu-border bg-menu-panel px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="inline-flex min-h-11 items-center rounded-full border border-menu-border bg-menu-card px-5 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="menu-item-editor-form"
            disabled={saving || !isOnline}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-menu-lime px-6 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            {editingItem ? 'Save changes' : 'Create item'}
          </button>
        </div>
      </div>
    </div>
  );
}
