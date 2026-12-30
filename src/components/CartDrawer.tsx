import { useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeCartItemCount,
  computeCartSubtotal,
  MAX_ITEM_QUANTITY,
  type CartContainer,
  type CartLineItem,
  type CartRevalidationResult,
} from '../lib/cart';
import type { AvailabilityResult } from '../lib/hours';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

interface CartDrawerProps {
  open: boolean;
  restaurantName: string;
  cart: CartContainer;
  fallbackAvailability: AvailabilityResult;
  revalidating: boolean;
  revalidationError: string | null;
  revalidation: CartRevalidationResult | null;
  checkoutReadyNotice: string | null;
  onClose: () => void;
  onRecheck: () => void;
  onAcceptPrices: () => void;
  onChangeQuantity: (lineId: string, nextQuantity: number) => void;
  onEditLine: (line: CartLineItem) => void;
  onRemoveLine: (lineId: string) => void;
  onClearCart: () => void;
  onProceedToCheckout: () => void;
  suppressEscape?: boolean;
}

export function CartDrawer({
  open,
  restaurantName,
  cart,
  fallbackAvailability,
  revalidating,
  revalidationError,
  revalidation,
  checkoutReadyNotice,
  onClose,
  onRecheck,
  onAcceptPrices,
  onChangeQuantity,
  onEditLine,
  onRemoveLine,
  onClearCart,
  onProceedToCheckout,
  suppressEscape = false,
}: CartDrawerProps) {
  useEffect(() => {
    if (!open || suppressEscape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, suppressEscape, onClose]);

  if (!open) return null;

  const itemCount = computeCartItemCount(cart.items);
  const currentSubtotal = computeCartSubtotal(cart.items);
  const activeAvailability = revalidation?.availability ?? fallbackAvailability;
  const orderingBlocked = revalidation ? revalidation.orderingBlocked : !fallbackAvailability.canOrder;

  const lineIssueById = new Map(
    (revalidation?.lineResults ?? []).map((entry) => [entry.lineId, entry])
  );

  const hasHardBlocker = Boolean(revalidation?.hasHardBlocker);
  const hasPriceChange = Boolean(revalidation?.hasPriceChange);

  const checkoutDisabled =
    cart.items.length === 0 ||
    revalidating ||
    orderingBlocked ||
    hasHardBlocker ||
    hasPriceChange;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs sm:justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-drawer-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-menu-border bg-menu-panel text-menu-text shadow-2xl sm:h-full sm:max-h-screen sm:rounded-t-none sm:rounded-l-3xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center pt-3 pb-1 sm:hidden" aria-hidden="true">
          <div className="h-1 w-10 rounded-full bg-menu-border" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-menu-border px-5 py-4">
          <div className="min-w-0">
            <h2
              id="cart-drawer-title"
              className="font-display text-lg font-semibold text-menu-text truncate"
            >
              Your cart
            </h2>
            <p className="text-xs text-menu-subtle truncate">
              {restaurantName} · {itemCount} {itemCount === 1 ? 'item' : 'items'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {cart.items.length > 0 && (
              <button
                type="button"
                onClick={onClearCart}
                className="rounded-full border border-menu-border bg-menu-card px-3 py-1.5 text-xs font-medium text-menu-muted transition-all duration-100 hover:text-menu-text active:scale-95 cursor-pointer"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cart"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-menu-border bg-menu-card text-menu-muted transition-transform duration-100 hover:text-menu-text active:scale-95 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable content */}
        <div className="no-scrollbar flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {/* Non-blocking live revalidation banner */}
          {revalidating ? (
            <div className="flex items-center gap-2.5 rounded-2xl border border-menu-border bg-menu-card px-4 py-3 text-xs text-menu-muted">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-menu-lime" aria-hidden="true" />
              <span>Checking live availability &amp; prices...</span>
            </div>
          ) : revalidationError ? (
            <div
              role="alert"
              className="flex items-start justify-between gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-950/50 px-4 py-3 text-xs text-amber-100"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                <span>Could not verify live menu prices right now. Retry before checkout.</span>
              </div>
              <button
                type="button"
                onClick={onRecheck}
                className="shrink-0 font-semibold text-amber-200 underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : cart.items.length > 0 && revalidation ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-menu-border bg-menu-card/60 px-4 py-2.5 text-[11px] text-menu-subtle">
              <span>Live menu checked</span>
              <button
                type="button"
                onClick={onRecheck}
                className="inline-flex items-center gap-1 font-medium text-menu-muted hover:text-menu-text cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Re-check
              </button>
            </div>
          ) : null}

          {/* Ordering blocked banner (closed / paused / offline / deactivated) */}
          {orderingBlocked && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-950/45 px-4 py-3 text-xs text-amber-100"
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-semibold text-amber-200">
                  {activeAvailability.headline} — checkout paused
                </p>
                <p className="leading-relaxed text-amber-100/90">
                  {activeAvailability.detail} Your cart is saved on this device.
                </p>
              </div>
            </div>
          )}

          {/* Price change acknowledgement box */}
          {hasPriceChange && revalidation && (
            <div
              role="alert"
              className="rounded-2xl border border-menu-lime/45 bg-menu-lime/10 px-4 py-3.5 text-xs"
            >
              <p className="font-semibold text-menu-lime">Menu prices changed</p>
              <p className="mt-1 leading-relaxed text-menu-text">
                Subtotal updated from{' '}
                <span className="font-mono line-through text-menu-subtle tabular-nums">
                  {formatInr(revalidation.oldSubtotal)}
                </span>{' '}
                to{' '}
                <span className="font-mono font-semibold text-menu-lime tabular-nums">
                  {formatInr(revalidation.newSubtotal)}
                </span>
                . Confirm before proceeding.
              </p>
              <button
                type="button"
                onClick={onAcceptPrices}
                className="mt-3 inline-flex min-h-9 items-center justify-center rounded-full bg-menu-lime px-4 py-1.5 text-xs font-semibold text-menu-canvas transition-all duration-100 hover:bg-menu-lime-hover active:scale-[0.97] cursor-pointer"
              >
                Accept new prices
              </button>
            </div>
          )}

          {/* Checkout verified inline notice (M3 terminal state before M4) */}
          {checkoutReadyNotice && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl border border-menu-lime/50 bg-menu-lime/15 px-4 py-3.5 text-xs text-menu-text"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-menu-lime" aria-hidden="true" />
              <p className="leading-relaxed font-medium">{checkoutReadyNotice}</p>
            </div>
          )}

          {/* Empty state */}
          {cart.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-menu-border bg-menu-card/60 px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-menu-card text-menu-subtle">
                <ShoppingBag className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-base font-semibold text-menu-text">
                Your cart is empty
              </h3>
              <p className="mt-1.5 text-xs text-menu-subtle">
                Tap any available dish to choose options and add it to your cart.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {cart.items.map((line) => {
                const lineCheck = lineIssueById.get(line.lineId);
                const issue = lineCheck?.issue ?? null;
                const isHardIssue =
                  issue === 'removed_or_hidden' ||
                  issue === 'sold_out' ||
                  issue === 'option_removed';

                return (
                  <li
                    key={line.lineId}
                    className={`rounded-2xl border p-4 transition-colors ${
                      isHardIssue
                        ? 'border-red-400/50 bg-red-950/30'
                        : issue === 'price_changed'
                          ? 'border-menu-lime/45 bg-menu-card'
                          : 'border-menu-border bg-menu-card'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display text-sm font-semibold text-menu-text">
                          {line.name}
                        </h3>
                        {(line.sizeLabel || line.addons.length > 0) && (
                          <p className="mt-1 text-xs text-menu-muted">
                            {[
                              line.sizeLabel,
                              ...line.addons.map((a) => `+ ${a.label}`),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {line.note && (
                          <p className="mt-1 text-xs italic text-menu-subtle">
                            Note: {line.note}
                          </p>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        {issue === 'price_changed' &&
                        lineCheck?.newLineTotal !== undefined ? (
                          <div className="font-mono tabular-nums">
                            <p className="text-[11px] line-through text-menu-subtle">
                              {formatInr(line.lineTotal)}
                            </p>
                            <p className="text-sm font-semibold text-menu-lime">
                              {formatInr(lineCheck.newLineTotal)}
                            </p>
                          </div>
                        ) : (
                          <p className="font-mono text-sm font-semibold text-menu-text tabular-nums">
                            {formatInr(line.lineTotal)}
                          </p>
                        )}
                        {issue === 'price_changed' &&
                        lineCheck?.newUnitPrice !== undefined ? (
                          <p className="font-mono text-[11px] tabular-nums">
                            <span className="line-through text-menu-subtle">
                              {formatInr(line.unitPrice)}
                            </span>{' '}
                            <span className="text-menu-lime">
                              {formatInr(lineCheck.newUnitPrice)} ea
                            </span>
                          </p>
                        ) : (
                          <p className="font-mono text-[11px] text-menu-subtle tabular-nums">
                            {formatInr(line.unitPrice)} ea
                          </p>
                        )}
                      </div>
                    </div>

                    {issue && lineCheck?.message && (
                      <p
                        className={`mt-2.5 text-xs font-medium leading-relaxed ${
                          isHardIssue ? 'text-red-200' : 'text-menu-lime'
                        }`}
                      >
                        {lineCheck.message}
                      </p>
                    )}

                    <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-menu-border/70">
                      <div className="flex items-center gap-2">
                        {issue !== 'removed_or_hidden' && issue !== 'sold_out' && (
                          <button
                            type="button"
                            onClick={() => onEditLine(line)}
                            className="inline-flex items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-2.5 py-1 text-[11px] font-medium text-menu-muted transition-all duration-100 hover:text-menu-text active:scale-95 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemoveLine(line.lineId)}
                          className="inline-flex items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-2.5 py-1 text-[11px] font-medium text-menu-muted transition-all duration-100 hover:border-red-400/50 hover:text-red-200 active:scale-95 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          Remove
                        </button>
                      </div>

                      <div className="inline-flex items-center gap-1 rounded-full border border-menu-border bg-menu-panel px-1 py-0.5">
                        <button
                          type="button"
                          onClick={() => onChangeQuantity(line.lineId, line.quantity - 1)}
                          aria-label={`Decrease quantity for ${line.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-menu-text transition-all duration-100 hover:bg-menu-card active:scale-95 cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-6 text-center font-mono text-xs font-semibold tabular-nums">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onChangeQuantity(line.lineId, line.quantity + 1)}
                          disabled={line.quantity >= MAX_ITEM_QUANTITY}
                          aria-label={`Increase quantity for ${line.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-menu-text transition-all duration-100 hover:bg-menu-card active:scale-95 disabled:opacity-35 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-menu-border bg-menu-panel px-5 py-4 space-y-3">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-menu-muted">Subtotal</span>
            <span className="font-mono text-lg font-semibold text-menu-text tabular-nums">
              {formatInr(
                hasPriceChange && revalidation ? revalidation.newSubtotal : currentSubtotal
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={onProceedToCheckout}
            disabled={checkoutDisabled}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-menu-lime px-6 text-sm font-semibold text-menu-canvas transition-all duration-100 hover:bg-menu-lime-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            {revalidating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Verifying cart...
              </>
            ) : (
              'Proceed to checkout'
            )}
          </button>

          {hasHardBlocker && !revalidating && (
            <p className="text-center text-[11px] text-red-200">
              Remove or update flagged items above to proceed.
            </p>
          )}
          {!hasHardBlocker && hasPriceChange && !revalidating && (
            <p className="text-center text-[11px] text-menu-lime">
              Accept the updated menu prices above to proceed.
            </p>
          )}
          {!hasHardBlocker && !hasPriceChange && orderingBlocked && !revalidating && (
            <p className="text-center text-[11px] text-amber-200">
              Checkout is blocked while ordering is unavailable.
            </p>
          )}
          {cart.items.length > 0 && (
            <p className="text-center text-[11px] text-menu-subtle">
              Saved on this device · Cash on Delivery / Pay at pickup
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
