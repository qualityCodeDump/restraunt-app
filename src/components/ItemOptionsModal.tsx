import { useEffect, useState } from 'react';
import { Minus, Plus, UtensilsCrossed, X } from 'lucide-react';
import {
  clampQuantity,
  computeUnitPrice,
  MAX_ITEM_QUANTITY,
  MAX_NOTE_LENGTH,
  roundCurrency,
  type CartLineItem,
} from '../lib/cart';
import type { MenuItemAddon, MenuItemDoc } from '../lib/models';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

interface ItemOptionsModalProps {
  item: MenuItemDoc;
  editingLine?: CartLineItem | null;
  onClose: () => void;
  onSubmit: (payload: {
    item: MenuItemDoc;
    sizeLabel: string | null;
    addons: MenuItemAddon[];
    quantity: number;
    note: string;
    editingLineId?: string;
  }) => void;
}

export function ItemOptionsModal({
  item,
  editingLine = null,
  onClose,
  onSubmit,
}: ItemOptionsModalProps) {
  const [selectedSize, setSelectedSize] = useState<string | null>(() => {
    if (editingLine?.sizeLabel && item.sizes.some((s) => s.label === editingLine.sizeLabel)) {
      return editingLine.sizeLabel;
    }
    return item.sizes.length === 1 ? item.sizes[0].label : null;
  });

  const [selectedAddons, setSelectedAddons] = useState<string[]>(() => {
    if (!editingLine) return [];
    const validLabels = new Set(item.addons.map((a) => a.label));
    return editingLine.addons
      .map((a) => a.label)
      .filter((label) => validLabels.has(label));
  });

  const [quantity, setQuantity] = useState<number>(() =>
    editingLine ? clampQuantity(editingLine.quantity) : 1
  );
  const [note, setNote] = useState<string>(() => editingLine?.note ?? '');
  const [imgFailed, setImgFailed] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const sizeRequired = item.sizes.length > 0;
  const matchedSize = selectedSize ? item.sizes.find((s) => s.label === selectedSize) ?? null : null;
  const chosenAddons = item.addons.filter((addon) => selectedAddons.includes(addon.label));

  const unitPrice = computeUnitPrice(item.price, matchedSize ? matchedSize.price : null, chosenAddons);
  const lineTotal = roundCurrency(unitPrice * quantity);

  const toggleAddon = (label: string) => {
    setSelectedAddons((prev) =>
      prev.includes(label) ? prev.filter((itemLabel) => itemLabel !== label) : [...prev, label]
    );
  };

  const handleConfirm = () => {
    if (item.soldOut) return;
    if (sizeRequired && !matchedSize) {
      setSizeError('Select a size to continue.');
      return;
    }
    setSizeError(null);
    onSubmit({
      item,
      sizeLabel: matchedSize ? matchedSize.label : null,
      addons: chosenAddons,
      quantity,
      note,
      editingLineId: editingLine?.lineId,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="item-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-menu-border bg-menu-panel text-menu-text shadow-2xl sm:rounded-3xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Top sheet handle on mobile */}
        <div className="flex justify-center pt-3 pb-1 sm:hidden" aria-hidden="true">
          <div className="h-1 w-10 rounded-full bg-menu-border" />
        </div>

        {/* Scrollable body */}
        <div className="no-scrollbar flex-1 overflow-y-auto px-5 pt-2 pb-5 sm:px-6 sm:pt-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              {item.imageUrl && !imgFailed ? (
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-16 w-16 shrink-0 rounded-2xl border border-menu-border object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-menu-border bg-menu-card text-menu-subtle"
                >
                  <UtensilsCrossed className="h-6 w-6" />
                </div>
              )}

              <div className="min-w-0">
                <h2
                  id="item-modal-title"
                  className="font-display text-xl font-semibold leading-tight text-menu-text"
                >
                  {item.name}
                </h2>
                <p className="mt-1 font-mono text-base font-semibold text-menu-lime tabular-nums">
                  {formatInr(unitPrice)}
                  {item.calories != null && item.calories > 0 && (
                    <span className="ml-2 font-sans text-xs font-normal text-menu-subtle">
                      · {item.calories} kcal
                    </span>
                  )}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close item options"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-menu-border bg-menu-card text-menu-muted transition-transform duration-100 hover:text-menu-text active:scale-95 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {item.description && (
            <p className="mt-4 text-sm leading-relaxed text-menu-muted">{item.description}</p>
          )}
          {item.ingredients && (
            <p className="mt-2 text-xs leading-relaxed text-menu-subtle">
              <span className="font-medium text-menu-muted">Ingredients:</span> {item.ingredients}
            </p>
          )}

          {/* Sizes (horizontal pill row — required where sizes exist) */}
          {item.sizes.length > 0 && (
            <div className="mt-6">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-menu-muted">
                  Size
                </h3>
                <span className="text-xs text-menu-lime">Required</span>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {item.sizes.map((size) => {
                  const active = selectedSize === size.label;
                  return (
                    <button
                      key={size.label}
                      type="button"
                      onClick={() => {
                        setSelectedSize(size.label);
                        if (sizeError) setSizeError(null);
                      }}
                      aria-pressed={active}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-all duration-100 active:scale-[0.97] cursor-pointer ${
                        active
                          ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                          : 'border-menu-border bg-menu-card text-menu-text hover:border-menu-subtle'
                      }`}
                    >
                      <span>{size.label}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          active ? 'text-menu-canvas/80' : 'text-menu-subtle'
                        }`}
                      >
                        {formatInr(size.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
              {sizeError && (
                <p role="alert" className="mt-2 text-xs font-medium text-amber-300">
                  {sizeError}
                </p>
              )}
            </div>
          )}

          {/* Add-ons (toggle chips) */}
          {item.addons.length > 0 && (
            <div className="mt-6">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-menu-muted">
                  Add-ons
                </h3>
                <span className="text-xs text-menu-subtle">Optional</span>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {item.addons.map((addon) => {
                  const active = selectedAddons.includes(addon.label);
                  return (
                    <button
                      key={addon.label}
                      type="button"
                      onClick={() => toggleAddon(addon.label)}
                      aria-pressed={active}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium transition-all duration-100 active:scale-[0.97] cursor-pointer ${
                        active
                          ? 'border-menu-lime bg-menu-lime/15 text-menu-lime'
                          : 'border-menu-border bg-menu-card text-menu-text hover:border-menu-subtle'
                      }`}
                    >
                      <span>{addon.label}</span>
                      <span className="font-mono tabular-nums opacity-85">
                        +{formatInr(addon.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Short optional note */}
          <div className="mt-6">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="item-note-input"
                className="text-xs font-semibold uppercase tracking-wide text-menu-muted"
              >
                Cooking note
              </label>
              <span className="font-mono text-[11px] text-menu-subtle tabular-nums">
                {note.length}/{MAX_NOTE_LENGTH}
              </span>
            </div>
            <textarea
              id="item-note-input"
              rows={2}
              maxLength={MAX_NOTE_LENGTH}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Optional instructions (e.g. less spice)"
              className="mt-2 w-full resize-none rounded-2xl border border-menu-border bg-menu-card px-4 py-3 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
            />
          </div>
        </div>

        {/* Sticky footer with quantity stepper + high-contrast pill CTA */}
        <div className="border-t border-menu-border bg-menu-panel px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div
              className="inline-flex h-12 items-center gap-1 rounded-full border border-menu-border bg-menu-card px-1.5"
              aria-label="Quantity"
            >
              <button
                type="button"
                onClick={() => setQuantity((prev) => clampQuantity(prev - 1))}
                disabled={quantity <= 1}
                aria-label="Decrease quantity"
                className="flex h-9 w-9 items-center justify-center rounded-full text-menu-text transition-all duration-100 hover:bg-menu-border active:scale-95 disabled:opacity-35 cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-7 text-center font-mono text-sm font-semibold tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((prev) => clampQuantity(prev + 1))}
                disabled={quantity >= MAX_ITEM_QUANTITY}
                aria-label="Increase quantity"
                className="flex h-9 w-9 items-center justify-center rounded-full text-menu-text transition-all duration-100 hover:bg-menu-border active:scale-95 disabled:opacity-35 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleConfirm}
              disabled={item.soldOut || (sizeRequired && !matchedSize)}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-menu-lime px-5 text-sm font-semibold text-menu-canvas transition-all duration-100 hover:bg-menu-lime-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <span>{editingLine ? 'Update Item' : 'Add to Cart'}</span>
              <span className="font-mono tabular-nums">· {formatInr(lineTotal)}</span>
            </button>
          </div>
          {sizeRequired && !matchedSize && (
            <p className="mt-2 text-center text-[11px] text-menu-subtle">
              Choose a size above to enable {editingLine ? 'updating' : 'adding'}.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
