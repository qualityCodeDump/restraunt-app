import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Phone,
  RefreshCw,
  Repeat2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  applyOrderItemChange,
  extendOrderDeadlineOnce,
  getRestaurantMenuForManagement,
  toggleMenuItemSoldOut,
  transitionOrderStatus,
} from '../lib/firestore';
import {
  OrderStatus,
  PaymentStatus,
  type MenuItemAddon,
  type MenuItemDoc,
  type OrderDoc,
} from '../lib/models';
import { formatCountdownRemaining, formatShortOrderRef, toMillisSafe } from '../lib/orderStatus';
import {
  MAX_UNAVAILABLE_REASON_LENGTH,
  applyItemRemove,
  applyItemReplace,
  buildCouldNotReachReason,
  buildItemChangeReason,
  buildReplacementItemSnapshot,
  recomputeOrderTotals,
  sanitizeUnavailableReason,
} from '../lib/orderUnavailable';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

type OutcomeTab = 'replace' | 'remove' | 'cancel' | 'unreachable';

interface ItemUnavailableSheetProps {
  restaurantId: string;
  order: OrderDoc;
  actorUid: string;
  isOnline: boolean;
  nowMs: number;
  onClose: () => void;
  onOrderChanged: (notice: { tone: 'success' | 'info' | 'error'; text: string }) => void;
}

export function ItemUnavailableSheet({
  restaurantId,
  order,
  actorUid,
  isOnline,
  nowMs,
  onClose,
  onOrderChanged,
}: ItemUnavailableSheetProps) {
  const isPending = order.status === OrderStatus.PENDING;
  const expiresMs = toMillisSafe(order.expiresAt);
  const isExpired = isPending && expiresMs !== null && nowMs > expiresMs;
  const countdown = isPending ? formatCountdownRemaining(order.expiresAt, nowMs) : null;

  const [selectedIndices, setSelectedIndices] = useState<number[]>(() =>
    order.items.length > 0 ? [0] : []
  );
  const [outcome, setOutcome] = useState<OutcomeTab>('replace');
  const [busy, setBusy] = useState(false);
  const [extending, setExtending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localInfo, setLocalInfo] = useState<string | null>(null);

  // Menu state for Replace outcome (M7 reuse)
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItemDoc[]>([]);
  const [menuLoaded, setMenuLoaded] = useState(false);

  const [replacementItemId, setReplacementItemId] = useState('');
  const [replacementSizeLabel, setReplacementSizeLabel] = useState<string | null>(null);
  const [replacementAddonLabels, setReplacementAddonLabels] = useState<string[]>([]);
  const [replacementQty, setReplacementQty] = useState(1);
  const [replacementNote, setReplacementNote] = useState('');

  // Shared confirmation & reason
  const [customerAgreed, setCustomerAgreed] = useState(false);
  const [customReason, setCustomReason] = useState('');
  const [cancelPaymentOutcome, setCancelPaymentOutcome] = useState<
    'unchanged' | PaymentStatus.NOT_COLLECTED | PaymentStatus.COLLECTED
  >(PaymentStatus.NOT_COLLECTED);

  // Post-save sold-out prompt (reuses M7 toggleMenuItemSoldOut)
  const [soldOutCandidates, setSoldOutCandidates] = useState<
    Array<{ itemId: string; name: string }>
  >([]);
  const [soldOutBusyId, setSoldOutBusyId] = useState<string | null>(null);
  const [markedSoldOutIds, setMarkedSoldOutIds] = useState<Record<string, boolean>>({});
  const [changeCompleted, setChangeCompleted] = useState(false);

  const loadReplacementMenu = useCallback(async () => {
    if (!restaurantId) return;
    setMenuLoading(true);
    setMenuError(null);
    try {
      const payload = await getRestaurantMenuForManagement(restaurantId);
      const available = payload.items.filter(
        (item) => item.deleted !== true && item.soldOut !== true
      );
      setMenuItems(available);
      setMenuLoaded(true);
      if (available.length > 0 && !available.some((m) => m.id === replacementItemId)) {
        const first = available[0];
        setReplacementItemId(first.id);
        setReplacementSizeLabel(first.sizes.length > 0 ? first.sizes[0].label : null);
        setReplacementAddonLabels([]);
      }
    } catch (err) {
      setMenuError(
        err instanceof Error ? err.message : 'Could not load menu items for replacement.'
      );
    } finally {
      setMenuLoading(false);
    }
  }, [replacementItemId, restaurantId]);

  useEffect(() => {
    if (outcome === 'replace' && !menuLoaded && !menuLoading) {
      void loadReplacementMenu();
    }
  }, [loadReplacementMenu, menuLoaded, menuLoading, outcome]);

  // Reset customer confirmation whenever selection, outcome, or replacement edits change
  useEffect(() => {
    setCustomerAgreed(false);
    setLocalError(null);
  }, [outcome, selectedIndices, replacementItemId, replacementSizeLabel, replacementAddonLabels, replacementQty]);

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  const selectedItems = useMemo(
    () => selectedIndices.map((i) => order.items[i]).filter(Boolean),
    [order.items, selectedIndices]
  );

  const selectedNames = useMemo(
    () => selectedItems.map((item) => item.name),
    [selectedItems]
  );

  const chosenReplacementDoc = useMemo(
    () => menuItems.find((item) => item.id === replacementItemId) ?? null,
    [menuItems, replacementItemId]
  );

  const chosenAddons: MenuItemAddon[] = useMemo(() => {
    if (!chosenReplacementDoc) return [];
    const set = new Set(replacementAddonLabels);
    return chosenReplacementDoc.addons.filter((a) => set.has(a.label));
  }, [chosenReplacementDoc, replacementAddonLabels]);

  const replacementSnapshot = useMemo(() => {
    if (!chosenReplacementDoc) return null;
    return buildReplacementItemSnapshot(chosenReplacementDoc, {
      sizeLabel: replacementSizeLabel,
      addons: chosenAddons,
      quantity: replacementQty,
      note: replacementNote,
    });
  }, [chosenAddons, chosenReplacementDoc, replacementNote, replacementQty, replacementSizeLabel]);

  const computedReplace = useMemo(() => {
    if (outcome !== 'replace') return null;
    if (selectedIndices.length !== 1) {
      return {
        ok: false as const,
        error: 'Select exactly 1 unavailable item to replace at a time.',
      };
    }
    if (!replacementSnapshot) {
      return { ok: false as const, error: 'Choose an in-stock replacement dish.' };
    }
    return applyItemReplace(order.items, selectedIndices[0], replacementSnapshot);
  }, [outcome, order.items, replacementSnapshot, selectedIndices]);

  const computedRemove = useMemo(() => {
    if (outcome !== 'remove') return null;
    return applyItemRemove(order.items, selectedIndices);
  }, [outcome, order.items, selectedIndices]);

  const previewTotals = useMemo(() => {
    if (outcome === 'replace' && computedReplace?.ok) {
      return recomputeOrderTotals(computedReplace.items, order.deliveryFee);
    }
    if (outcome === 'remove' && computedRemove?.ok) {
      return recomputeOrderTotals(computedRemove.items, order.deliveryFee);
    }
    return null;
  }, [computedRemove, computedReplace, order.deliveryFee, outcome]);

  const autoReasonSuggestion = useMemo(() => {
    if (outcome === 'replace' && selectedItems.length === 1 && replacementSnapshot) {
      return `Replaced ${selectedItems[0].name} with ${replacementSnapshot.quantity}× ${replacementSnapshot.name} (customer agreed).`;
    }
    if (outcome === 'remove' && selectedNames.length > 0) {
      return `Removed unavailable ${selectedNames.join(', ')} (customer agreed).`;
    }
    if (outcome === 'unreachable') {
      return buildCouldNotReachReason(selectedNames);
    }
    if (outcome === 'cancel' && selectedNames.length > 0) {
      return `Item unavailable: ${selectedNames.join(', ')}.`;
    }
    return '';
  }, [outcome, replacementSnapshot, selectedItems, selectedNames]);

  const handleExtendDeadline = async () => {
    if (!isOnline || extending || !isPending || order.extendedOnce || isExpired) return;
    setExtending(true);
    setLocalError(null);
    setLocalInfo(null);
    try {
      const result = await extendOrderDeadlineOnce(restaurantId, order.id, actorUid);
      if (result.status === 'extended') {
        setLocalInfo('Deadline extended by +10 minutes (single use complete).');
        onOrderChanged({
          tone: 'success',
          text: `Order #${formatShortOrderRef(order.id)} deadline extended by +10 min.`,
        });
      } else if (result.status === 'already_extended') {
        setLocalError('Deadline was already extended once for this order.');
      } else if (result.status === 'expired') {
        setLocalError('This order deadline has already expired and cannot be extended.');
      } else if (result.status === 'permission_denied') {
        setLocalError('Extension denied by Security Rules (order expired or already extended).');
      } else {
        setLocalError('Order is no longer pending and cannot be extended.');
      }
    } catch {
      setLocalError('Could not extend deadline right now. Check connection and retry.');
    } finally {
      setExtending(false);
    }
  };

  const handleMarkSoldOut = async (itemId: string, name: string) => {
    if (!isOnline || soldOutBusyId) return;
    setSoldOutBusyId(itemId);
    setLocalError(null);
    try {
      await toggleMenuItemSoldOut(restaurantId, itemId, actorUid, true);
      setMarkedSoldOutIds((prev) => ({ ...prev, [itemId]: true }));
      setLocalInfo(`Marked "${name}" as Sold out on the live menu.`);
    } catch {
      setLocalError(`Could not mark "${name}" as sold out right now.`);
    } finally {
      setSoldOutBusyId(null);
    }
  };

  const handleSaveItemChange = async () => {
    if (!isOnline || busy || !customerAgreed) return;
    const result = outcome === 'replace' ? computedReplace : computedRemove;
    if (!result || !result.ok) {
      setLocalError(result?.error ?? 'Check your selection before saving.');
      return;
    }
    if (result.items.length === 0) {
      setLocalError(
        'Remove all items would leave an empty order. Use Cancel order with a reason instead.'
      );
      return;
    }

    const reasonText = buildItemChangeReason(customReason || autoReasonSuggestion);
    setBusy(true);
    setLocalError(null);
    setLocalInfo(null);
    try {
      const outcomeRes = await applyOrderItemChange(restaurantId, order.id, actorUid, {
        nextItems: result.items,
        reason: reasonText,
      });

      if (outcomeRes.status === 'updated') {
        const uniqueCandidates = Array.from(
          new Map(selectedItems.map((i) => [i.itemId, { itemId: i.itemId, name: i.name }])).values()
        );
        setSoldOutCandidates(uniqueCandidates);
        setChangeCompleted(true);
        onOrderChanged({
          tone: 'success',
          text: `Order #${formatShortOrderRef(order.id)} updated (${formatInr(
            order.total
          )} → ${formatInr(outcomeRes.total)}).`,
        });
      } else if (outcomeRes.status === 'empty_items') {
        setLocalError(
          'Remove all items would leave an empty order. Use Cancel order with a reason instead.'
        );
      } else if (outcomeRes.status === 'expired') {
        setLocalError('This order deadline expired before the edit was saved.');
      } else if (outcomeRes.status === 'stale_state') {
        setLocalError(
          `Order moved to ${outcomeRes.currentStatus} concurrently. Refresh and try again.`
        );
      } else if (outcomeRes.status === 'permission_denied') {
        setLocalError(
          'Update denied by Security Rules (order expired, changed concurrently, or invalid totals).'
        );
      } else if (outcomeRes.status === 'invalid') {
        setLocalError(outcomeRes.message);
      } else {
        setLocalError('Order was not found.');
      }
    } catch {
      setLocalError('Could not save item change right now. Check connection and retry.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrReject = async (target: OrderStatus.CANCELLED | OrderStatus.REJECTED) => {
    if (!isOnline || busy) return;
    const reason = sanitizeUnavailableReason(customReason || autoReasonSuggestion);
    if (reason.length === 0) {
      setLocalError('Enter a short reason (1–200 chars) before submitting.');
      return;
    }

    setBusy(true);
    setLocalError(null);
    setLocalInfo(null);
    try {
      const outcomeRes = await transitionOrderStatus(
        restaurantId,
        order.id,
        actorUid,
        order.status,
        target,
        {
          reason,
          ...(target === OrderStatus.CANCELLED &&
          order.status !== OrderStatus.PENDING &&
          cancelPaymentOutcome !== 'unchanged'
            ? { paymentStatus: cancelPaymentOutcome }
            : {}),
        }
      );

      if (outcomeRes.status === 'updated') {
        const uniqueCandidates = Array.from(
          new Map(selectedItems.map((i) => [i.itemId, { itemId: i.itemId, name: i.name }])).values()
        );
        setSoldOutCandidates(uniqueCandidates);
        setChangeCompleted(true);
        onOrderChanged({
          tone: 'success',
          text: `Order #${formatShortOrderRef(order.id)} marked ${
            target === OrderStatus.REJECTED ? 'Rejected' : 'Cancelled'
          }.`,
        });
      } else if (outcomeRes.status === 'stale_state') {
        setLocalError(
          `Order already changed to ${outcomeRes.currentStatus} concurrently (first write wins).`
        );
      } else if (outcomeRes.status === 'permission_denied') {
        setLocalError('Action denied by Security Rules. Refresh the dashboard.');
      } else if (outcomeRes.status === 'invalid') {
        setLocalError(outcomeRes.message);
      } else {
        setLocalError('Order could not be updated.');
      }
    } catch {
      setLocalError('Could not update order status right now. Check connection and retry.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded-2xl border border-amber-400/50 bg-menu-canvas/90 p-4 sm:p-5 space-y-4">
      {/* Sheet header */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-display text-sm font-semibold text-amber-200">
              Item unavailable — #{formatShortOrderRef(order.id)}
            </h4>
            {isPending && countdown && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-950/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200 tabular-nums">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {countdown} left
              </span>
            )}
          </div>
          <p className="text-xs text-menu-muted">
            Call the customer before changing items or prices. Nothing is substituted without consent.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close item unavailable sheet"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-menu-border bg-menu-card text-menu-muted hover:text-menu-text cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Prominent tel: call CTA + pending-only Extend deadline button */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-menu-border bg-menu-panel p-3">
        {order.customerPhone ? (
          <a
            href={`tel:${order.customerPhone.replace(/\s+/g, '')}`}
            className="inline-flex min-h-10 items-center gap-2 rounded-full bg-menu-lime px-4 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover"
          >
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            Call {order.customerName}: {order.customerPhone}
          </a>
        ) : (
          <span className="text-xs text-menu-subtle">No customer phone on order.</span>
        )}

        {isPending && (
          <button
            type="button"
            disabled={!isOnline || extending || order.extendedOnce || isExpired}
            onClick={() => void handleExtendDeadline()}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-colors ${
              order.extendedOnce
                ? 'border-amber-400/40 bg-amber-950/60 text-amber-200 cursor-not-allowed opacity-85'
                : 'border-menu-lime/50 bg-menu-lime/10 text-menu-lime hover:bg-menu-lime/20 disabled:opacity-50 cursor-pointer'
            }`}
          >
            {extending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {order.extendedOnce ? 'Extended (+10 min) used' : 'Extend deadline +10 min'}
          </button>
        )}
      </div>

      {isPending && order.extendedOnce && (
        <div className="rounded-xl border border-amber-400/35 bg-amber-950/40 px-3 py-2 text-[11px] text-amber-100">
          This order&apos;s deadline was already extended once (+10 min). If the customer cannot be
          reached before expiry, cancel or reject with a reason.
        </div>
      )}

      {/* Post-save sold-out prompt (reuses M7 toggleMenuItemSoldOut) */}
      {changeCompleted ? (
        <div className="space-y-3 rounded-2xl border border-menu-lime/40 bg-menu-lime/10 p-4 text-xs">
          <p className="font-semibold text-menu-lime flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Order updated. Mark unavailable item(s) as Sold out on the menu?
          </p>
          <div className="flex flex-wrap gap-2">
            {soldOutCandidates.map((cand) => {
              const done = Boolean(markedSoldOutIds[cand.itemId]);
              const isBusy = soldOutBusyId === cand.itemId;
              return (
                <button
                  key={cand.itemId}
                  type="button"
                  disabled={!isOnline || done || Boolean(soldOutBusyId)}
                  onClick={() => void handleMarkSoldOut(cand.itemId, cand.name)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-semibold ${
                    done
                      ? 'border-menu-lime/40 bg-menu-panel text-menu-lime cursor-default'
                      : 'border-amber-400/50 bg-amber-950/60 text-amber-100 hover:bg-amber-950 cursor-pointer disabled:opacity-50'
                  }`}
                >
                  {isBusy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                  {done ? `Marked "${cand.name}" Sold out` : `Mark "${cand.name}" as Sold out`}
                </button>
              );
            })}
          </div>
          {localInfo && <p className="text-menu-lime">{localInfo}</p>}
          {localError && <p className="text-red-200">{localError}</p>}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-9 items-center rounded-full bg-menu-lime px-4 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover cursor-pointer"
          >
            Done
          </button>
        </div>
      ) : (
        <>
          {/* Step 1: Select unavailable items */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-menu-text">1. Select unavailable item(s)</p>
            <ul className="space-y-1.5">
              {order.items.map((item, idx) => {
                const checked = selectedIndices.includes(idx);
                return (
                  <li key={`${item.itemId}-${idx}`}>
                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-menu-border bg-menu-panel px-3 py-2 text-xs hover:border-menu-subtle">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleIndex(idx)}
                          className="h-4 w-4 accent-menu-lime"
                        />
                        <span className="truncate text-menu-text">
                          <span className="font-mono text-menu-lime">{item.quantity}×</span>{' '}
                          {item.name}
                          {item.sizeLabel ? ` (${item.sizeLabel})` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-menu-muted tabular-nums">
                        {formatInr(item.lineTotal)}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Step 2: Choose outcome */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-menu-text">2. Choose outcome</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'replace', label: 'Replace item', Icon: Repeat2 },
                  { id: 'remove', label: 'Remove item', Icon: Trash2 },
                  { id: 'cancel', label: 'Cancel order', Icon: XCircle },
                  { id: 'unreachable', label: 'Could not reach', Icon: Phone },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setOutcome(id)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold cursor-pointer ${
                    outcome === id
                      ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                      : 'border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Replace item controls */}
          {outcome === 'replace' && (
            <div className="space-y-3 rounded-2xl border border-menu-border bg-menu-panel p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-menu-text">Select in-stock replacement</p>
                <button
                  type="button"
                  disabled={menuLoading}
                  onClick={() => void loadReplacementMenu()}
                  className="inline-flex items-center gap-1 text-[11px] text-menu-lime hover:underline cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${menuLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Reload menu
                </button>
              </div>

              {menuLoading ? (
                <p className="flex items-center gap-2 text-menu-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-menu-lime" aria-hidden="true" />
                  Loading available dishes...
                </p>
              ) : menuError ? (
                <p className="text-red-200">{menuError}</p>
              ) : menuItems.length === 0 ? (
                <p className="text-amber-200">
                  No in-stock replacement items available. Remove the item or cancel the order.
                </p>
              ) : (
                <>
                  <select
                    value={replacementItemId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setReplacementItemId(nextId);
                      const found = menuItems.find((m) => m.id === nextId);
                      setReplacementSizeLabel(
                        found && found.sizes.length > 0 ? found.sizes[0].label : null
                      );
                      setReplacementAddonLabels([]);
                    }}
                    className="w-full rounded-xl border border-menu-border bg-menu-card px-3 py-2 text-xs text-menu-text focus:border-menu-lime focus:outline-none"
                  >
                    {menuItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} — {formatInr(item.price)}
                      </option>
                    ))}
                  </select>

                  {chosenReplacementDoc && chosenReplacementDoc.sizes.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-menu-subtle">Size</p>
                      <div className="flex flex-wrap gap-1.5">
                        {chosenReplacementDoc.sizes.map((size) => (
                          <button
                            key={size.label}
                            type="button"
                            onClick={() => setReplacementSizeLabel(size.label)}
                            className={`rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer ${
                              replacementSizeLabel === size.label
                                ? 'border-menu-lime bg-menu-lime/15 text-menu-lime'
                                : 'border-menu-border bg-menu-card text-menu-muted'
                            }`}
                          >
                            {size.label} · {formatInr(size.price)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {chosenReplacementDoc && chosenReplacementDoc.addons.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-menu-subtle">Add-ons</p>
                      <div className="flex flex-wrap gap-2">
                        {chosenReplacementDoc.addons.map((addon) => {
                          const active = replacementAddonLabels.includes(addon.label);
                          return (
                            <label
                              key={addon.label}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3 py-1 text-[11px] text-menu-text"
                            >
                              <input
                                type="checkbox"
                                checked={active}
                                onChange={() =>
                                  setReplacementAddonLabels((prev) =>
                                    prev.includes(addon.label)
                                      ? prev.filter((l) => l !== addon.label)
                                      : [...prev, addon.label]
                                  )
                                }
                                className="accent-menu-lime"
                              />
                              {addon.label} (+{formatInr(addon.price)})
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div>
                      <label className="text-[11px] text-menu-subtle">Quantity</label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={replacementQty}
                        onChange={(e) =>
                          setReplacementQty(Math.max(1, Math.min(20, Number(e.target.value) || 1)))
                        }
                        className="mt-1 w-full rounded-xl border border-menu-border bg-menu-card px-3 py-1.5 font-mono text-xs text-menu-text"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] text-menu-subtle">Note (optional)</label>
                      <input
                        type="text"
                        maxLength={200}
                        value={replacementNote}
                        onChange={(e) => setReplacementNote(e.target.value)}
                        placeholder="e.g. Less spicy"
                        className="mt-1 w-full rounded-xl border border-menu-border bg-menu-card px-3 py-1.5 text-xs text-menu-text placeholder:text-menu-subtle"
                      />
                    </div>
                  </div>
                </>
              )}

              {computedReplace && !computedReplace.ok && (
                <p className="text-amber-200">{computedReplace.error}</p>
              )}
            </div>
          )}

          {/* Remove item guard */}
          {outcome === 'remove' && computedRemove && !computedRemove.ok && (
            <div
              role="alert"
              className="rounded-2xl border border-red-400/50 bg-red-950/45 p-3.5 text-xs text-red-100 space-y-2"
            >
              <p className="flex items-start gap-2 font-semibold text-red-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{computedRemove.error}</span>
              </p>
              {computedRemove.emptyOrder && (
                <button
                  type="button"
                  onClick={() => {
                    setOutcome('cancel');
                    setCustomReason(
                      sanitizeUnavailableReason(`All ordered items unavailable: ${selectedNames.join(', ')}.`)
                    );
                  }}
                  className="inline-flex min-h-9 items-center rounded-full bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                >
                  Switch to Cancel order
                </button>
              )}
            </div>
          )}

          {/* Could not reach notice */}
          {outcome === 'unreachable' && (
            <div className="rounded-2xl border border-amber-400/40 bg-amber-950/40 p-3.5 text-xs text-amber-100 space-y-1.5">
              <p className="font-semibold text-amber-200">Nothing is substituted.</p>
              <p className="leading-relaxed">
                If the customer cannot be reached, reject or cancel this order with the audit note
                below — or extend the deadline once above (pending orders only) to try calling again.
              </p>
            </div>
          )}

          {/* Live Old total -> New total diff for Replace / Remove */}
          {(outcome === 'replace' || outcome === 'remove') && previewTotals && (
            <div className="rounded-2xl border border-menu-lime/40 bg-menu-lime/10 p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-menu-text">Updated total preview</span>
                <span className="font-mono text-sm tabular-nums">
                  <span className="line-through text-menu-subtle">{formatInr(order.total)}</span>
                  <span className="mx-2 text-menu-subtle">→</span>
                  <span className="font-bold text-menu-lime">{formatInr(previewTotals.total)}</span>
                </span>
              </div>
              <p className="text-[11px] text-menu-muted">
                Subtotal: {formatInr(order.subtotal)} → {formatInr(previewTotals.subtotal)} ·
                Delivery fee unchanged: {formatInr(order.deliveryFee)}
              </p>
              <label className="flex cursor-pointer items-start gap-2.5 pt-1 text-xs text-menu-text">
                <input
                  type="checkbox"
                  checked={customerAgreed}
                  onChange={(e) => setCustomerAgreed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-menu-lime"
                />
                <span>
                  I read the new total of{' '}
                  <strong className="font-mono text-menu-lime">
                    {formatInr(previewTotals.total)}
                  </strong>{' '}
                  to the customer and they agreed.
                </span>
              </label>
            </div>
          )}

          {/* Reason textarea */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor={`unavail-reason-${order.id}`} className="font-semibold text-menu-text">
                Audit reason (saved in order history)
              </label>
              <span className="font-mono text-[11px] text-menu-subtle tabular-nums">
                {(customReason || autoReasonSuggestion).length}/{MAX_UNAVAILABLE_REASON_LENGTH}
              </span>
            </div>
            <textarea
              id={`unavail-reason-${order.id}`}
              rows={2}
              maxLength={MAX_UNAVAILABLE_REASON_LENGTH}
              value={customReason}
              onChange={(e) =>
                setCustomReason(e.target.value.slice(0, MAX_UNAVAILABLE_REASON_LENGTH))
              }
              placeholder={autoReasonSuggestion || 'Short reason (1–200 characters)'}
              className="w-full rounded-xl border border-menu-border bg-menu-panel px-3 py-2 text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
            />
          </div>

          {/* Payment outcome for accepted cancel */}
          {(outcome === 'cancel' || outcome === 'unreachable') && !isPending && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-menu-subtle">Payment outcome:</span>
              {(['unchanged', PaymentStatus.NOT_COLLECTED, PaymentStatus.COLLECTED] as const).map(
                (opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setCancelPaymentOutcome(opt)}
                    className={`min-h-8 rounded-full border px-3 text-[11px] font-semibold cursor-pointer ${
                      cancelPaymentOutcome === opt
                        ? 'border-menu-lime bg-menu-lime/15 text-menu-lime'
                        : 'border-menu-border bg-menu-card text-menu-muted'
                    }`}
                  >
                    {opt === 'unchanged'
                      ? 'Leave Due'
                      : opt === PaymentStatus.NOT_COLLECTED
                        ? 'Not collected'
                        : 'Collected'}
                  </button>
                )
              )}
            </div>
          )}

          {localInfo && (
            <p className="rounded-xl border border-menu-lime/35 bg-menu-lime/10 px-3 py-2 text-xs text-menu-lime">
              {localInfo}
            </p>
          )}
          {localError && (
            <p
              role="alert"
              className="rounded-xl border border-red-400/40 bg-red-950/45 px-3 py-2 text-xs text-red-100"
            >
              {localError}
            </p>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {(outcome === 'replace' || outcome === 'remove') && (
              <button
                type="button"
                disabled={
                  !isOnline ||
                  busy ||
                  isExpired ||
                  !customerAgreed ||
                  (outcome === 'replace' ? !computedReplace?.ok : !computedRemove?.ok)
                }
                onClick={() => void handleSaveItemChange()}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-menu-lime px-5 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Save change
              </button>
            )}

            {outcome === 'cancel' && (
              <button
                type="button"
                disabled={
                  !isOnline ||
                  busy ||
                  sanitizeUnavailableReason(customReason || autoReasonSuggestion).length === 0
                }
                onClick={() => void handleCancelOrReject(OrderStatus.CANCELLED)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Confirm Cancel order
              </button>
            )}

            {outcome === 'unreachable' && (
              <>
                {isPending && (
                  <button
                    type="button"
                    disabled={!isOnline || busy}
                    onClick={() => void handleCancelOrReject(OrderStatus.REJECTED)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    Reject (could not reach)
                  </button>
                )}
                <button
                  type="button"
                  disabled={!isOnline || busy}
                  onClick={() => void handleCancelOrReject(OrderStatus.CANCELLED)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-red-400/50 bg-red-950/50 px-5 text-xs font-semibold text-red-100 hover:bg-red-950/80 disabled:opacity-50 cursor-pointer"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  Cancel (could not reach)
                </button>
              </>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-11 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-muted hover:text-menu-text cursor-pointer"
            >
              Close
            </button>
          </div>
        </>
      )}
    </div>
  );
}
