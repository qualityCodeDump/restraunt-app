import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MapPin,
  Phone,
  ReceiptText,
  RefreshCw,
  Store,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { hasOrderBeenModified } from '../lib/orderUnavailable';
import { useAuth } from '../hooks/useAuth';
import {
  cancelPendingOrder,
  getCustomerOrderById,
  getRestaurantBySlug,
} from '../lib/firestore';
import { formatIstTimestamp } from '../lib/hours';
import { OrderStatus, OrderType, type OrderDoc, type RestaurantDoc } from '../lib/models';
import {
  MAX_CANCEL_REASON_LENGTH,
  POLL_INTERVAL_MS,
  canCustomerCancelOrder,
  computeEffectiveOrderStatus,
  formatCountdownRemaining,
  formatShortOrderRef,
  getLatestStatusReason,
  getOrderStatusBadgeClasses,
  getOrderStatusDescription,
  getOrderStatusHeadline,
  getOrderStatusLabel,
  isFinalOrderStatus,
  isTerminalAlertStatus,
} from '../lib/orderStatus';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

export function CustomerOrderConfirmPage() {
  const { slug = '', orderId = '' } = useParams<{ slug: string; orderId: string }>();
  const { user, authReady, authBusy, signInGoogle } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [order, setOrder] = useState<OrderDoc | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [isPageVisible, setIsPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );

  // Inline cancel confirmation state (no window.confirm/alert)
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<{
    tone: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);
  const [showOriginalItems, setShowOriginalItems] = useState(false);

  const pollReqIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchOrderFromServer = useCallback(
    async (targetRestaurantId: string, options?: { silent?: boolean }) => {
      if (!user) return;
      const reqId = ++pollReqIdRef.current;
      if (!options?.silent) setRefreshing(true);
      try {
        const foundOrder = await getCustomerOrderById(targetRestaurantId, orderId);
        if (!mountedRef.current || reqId !== pollReqIdRef.current) return;
        if (!foundOrder) {
          setOrder(null);
          setError('Order not found for your account.');
          return;
        }
        if (foundOrder.customerId !== user.uid) {
          setOrder(null);
          setError('You do not have permission to view this order.');
          return;
        }
        setOrder(foundOrder);
        setError(null);
        setLastCheckedAt(new Date());
        setNowMs(Date.now());
      } catch {
        if (!mountedRef.current || reqId !== pollReqIdRef.current) return;
        if (!options?.silent) {
          setError(
            'Could not refresh this order. Check your connection and ensure you are signed in with the account that placed it.'
          );
        }
      } finally {
        if (mountedRef.current && reqId === pollReqIdRef.current) {
          setRefreshing(false);
        }
      }
    },
    [orderId, user]
  );

  // Initial cold-load fetch (uses getDocFromServer and verifies customerId === user.uid)
  useEffect(() => {
    let active = true;
    if (!authReady) return;

    if (!user) {
      setLoading(false);
      setOrder(null);
      return;
    }

    setLoading(true);
    setError(null);
    setCancelSheetOpen(false);
    setCancelNotice(null);

    async function load() {
      try {
        const foundRestaurant = await getRestaurantBySlug(slug);
        if (!active) return;
        if (!foundRestaurant) {
          setRestaurant(null);
          setError('Restaurant not found.');
          return;
        }
        setRestaurant(foundRestaurant);

        const foundOrder = await getCustomerOrderById(foundRestaurant.id, orderId);
        if (!active) return;
        if (!foundOrder) {
          setOrder(null);
          setError('Order not found for your account.');
          return;
        }
        if (foundOrder.customerId !== user?.uid) {
          setOrder(null);
          setError('You do not have permission to view this order.');
          return;
        }
        setOrder(foundOrder);
        setLastCheckedAt(new Date());
        setNowMs(Date.now());
      } catch {
        if (!active) return;
        setError(
          'Could not load this order. Ensure you are signed in with the account that placed it.'
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [authReady, user, slug, orderId]);

  const effectiveStatus = useMemo(
    () => (order ? computeEffectiveOrderStatus(order, nowMs) : null),
    [order, nowMs]
  );
  const isFinal = effectiveStatus ? isFinalOrderStatus(effectiveStatus) : false;
  const allowCancel = order ? canCustomerCancelOrder(order, nowMs) : false;

  // Local 1-second countdown tick only while stored status is PENDING (0 Firestore reads)
  useEffect(() => {
    if (!order || order.status !== OrderStatus.PENDING || effectiveStatus === OrderStatus.EXPIRED) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [effectiveStatus, order]);

  // Visibility & online/offline event handlers (immediate refetch on return/reconnect)
  useEffect(() => {
    const handleVisibility = () => {
      const visible = document.visibilityState !== 'hidden';
      setIsPageVisible(visible);
      if (visible && restaurant && user && order && !isFinal) {
        void fetchOrderFromServer(restaurant.id, { silent: true });
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      if (restaurant && user && order && !isFinal) {
        void fetchOrderFromServer(restaurant.id, { silent: true });
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchOrderFromServer, isFinal, order, restaurant, user]);

  // 30-second polling while order is non-final, tab is visible, and browser is online
  useEffect(() => {
    if (!restaurant || !user || !order || isFinal || !isPageVisible || !isOnline) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchOrderFromServer(restaurant.id, { silent: true });
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [fetchOrderFromServer, isFinal, isOnline, isPageVisible, order, restaurant, user]);

  // Close cancel sheet automatically if order stops being cancellable
  useEffect(() => {
    if (!allowCancel && cancelSheetOpen) {
      setCancelSheetOpen(false);
    }
  }, [allowCancel, cancelSheetOpen]);

  const handleConfirmCancel = useCallback(async () => {
    if (!restaurant || !order || !user || cancelling) return;
    if (!isOnline) {
      setCancelNotice({
        tone: 'error',
        text: 'You appear to be offline. Reconnect before cancelling this order.',
      });
      return;
    }

    setCancelling(true);
    setCancelNotice(null);
    try {
      const outcome = await cancelPendingOrder(
        restaurant.id,
        order.id,
        user.uid,
        cancelReason
      );

      if (outcome.status === 'cancelled') {
        setCancelSheetOpen(false);
        setCancelReason('');
        setCancelNotice({
          tone: 'success',
          text: 'Your order has been cancelled.',
        });
      } else if (outcome.status === 'expired') {
        setCancelSheetOpen(false);
        setCancelNotice({
          tone: 'info',
          text: 'The acceptance deadline has already passed. Showing the latest order status.',
        });
      } else if (outcome.status === 'not_pending') {
        setCancelSheetOpen(false);
        setCancelNotice({
          tone: 'info',
          text: `This order is no longer Pending (current status: ${getOrderStatusLabel(
            outcome.currentStatus
          )}).`,
        });
      } else if (outcome.status === 'permission_denied') {
        setCancelSheetOpen(false);
        setCancelNotice({
          tone: 'error',
          text: 'Cancellation was rejected because the order state or deadline changed. Refreshed latest status below.',
        });
      } else {
        setCancelSheetOpen(false);
        setCancelNotice({
          tone: 'error',
          text: 'Order could not be found.',
        });
      }

      await fetchOrderFromServer(restaurant.id, { silent: false });
    } catch {
      setCancelNotice({
        tone: 'error',
        text: 'Could not cancel right now. Check your connection and try again.',
      });
    } finally {
      if (mountedRef.current) setCancelling(false);
    }
  }, [cancelReason, cancelling, fetchOrderFromServer, isOnline, order, restaurant, user]);

  if (!authReady || loading) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-6 flex items-center gap-2.5 text-sm text-menu-muted">
        <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
        <span>Loading order status...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8 space-y-4">
        <h1 className="font-display text-xl font-semibold text-menu-text">
          Sign in to view your order
        </h1>
        <p className="text-sm text-menu-muted">
          Order details are private to the Google account that placed the order.
        </p>
        <button
          type="button"
          onClick={() => void signInGoogle()}
          disabled={authBusy}
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-menu-lime px-6 text-sm font-semibold text-menu-canvas hover:bg-menu-lime-hover cursor-pointer"
        >
          {authBusy ? 'Signing in...' : 'Continue with Google'}
        </button>
      </section>
    );
  }

  if (error || !order || !restaurant || !effectiveStatus) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8 space-y-4">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <h1 className="font-display text-xl font-semibold text-menu-text">
              Order unavailable
            </h1>
            <p className="mt-1.5 text-sm text-menu-muted">
              {error || 'This order could not be displayed.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Link
            to={`/customer/${slug}`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to menu
          </Link>
          <Link
            to={`/customer/${slug}/orders`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-muted hover:text-menu-text"
          >
            <ReceiptText className="h-4 w-4" aria-hidden="true" />
            My orders
          </Link>
        </div>
      </section>
    );
  }

  const shortOrderRef = formatShortOrderRef(order.id);
  const createdDate = order.createdAt?.toDate?.() ?? null;
  const expiresDate = order.expiresAt?.toDate?.() ?? null;
  const countdownText =
    effectiveStatus === OrderStatus.PENDING
      ? formatCountdownRemaining(order.expiresAt, nowMs)
      : null;
  const showTerminalAlert = isTerminalAlertStatus(effectiveStatus);
  const statusReason = getLatestStatusReason(order.statusHistory, effectiveStatus);

  const heroBorderClass = showTerminalAlert
    ? effectiveStatus === OrderStatus.EXPIRED
      ? 'border-amber-400/45'
      : 'border-red-400/45'
    : 'border-menu-lime/40';

  const renderStatusIcon = () => {
    if (effectiveStatus === OrderStatus.COMPLETED) {
      return <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
    }
    if (effectiveStatus === OrderStatus.REJECTED || effectiveStatus === OrderStatus.CANCELLED) {
      return <XCircle className="h-3.5 w-3.5" aria-hidden="true" />;
    }
    return <Clock className="h-3.5 w-3.5" aria-hidden="true" />;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Offline warning (no queued cancels) */}
      {!isOnline && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-100"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <p>
            You are offline. Status updates and cancellation are paused until you reconnect.
          </p>
        </div>
      )}

      {/* Status hero — never says "confirmed" while pending */}
      <section className={`rounded-3xl border ${heroBorderClass} bg-menu-panel p-6 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${getOrderStatusBadgeClasses(
                effectiveStatus
              )}`}
            >
              {renderStatusIcon()}
              {getOrderStatusLabel(effectiveStatus)}
            </span>
            <span className="font-mono text-xs text-menu-subtle">Order #{shortOrderRef}</span>
            {countdownText && (
              <span className="rounded-full border border-menu-border bg-menu-card px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300 tabular-nums">
                {countdownText} left
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void fetchOrderFromServer(restaurant.id, { silent: false })}
            disabled={refreshing || !isOnline}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3.5 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-menu-text">
            {getOrderStatusHeadline(effectiveStatus, order.type)}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-menu-muted">
            {effectiveStatus === OrderStatus.PENDING ? (
              <>
                Your order has been sent to <strong className="text-menu-text">{restaurant.name}</strong>
                . It is not confirmed until the restaurant accepts it.
              </>
            ) : (
              getOrderStatusDescription(effectiveStatus, order.type)
            )}
          </p>
        </div>

        {/* M8: Extended-deadline notice (pending orders only) */}
        {order.extendedOnce && effectiveStatus === OrderStatus.PENDING && (
          <div className="rounded-2xl border border-amber-400/40 bg-amber-950/40 px-4 py-3 text-xs text-amber-100">
            <p className="font-semibold text-amber-200">Acceptance deadline extended (+10 min)</p>
            <p className="mt-0.5 leading-relaxed">
              The restaurant extended the response window once to reach you about an item on your
              order. Please keep your phone nearby.
            </p>
          </div>
        )}

        {/* Terminal reason box (Rejected / Expired / Cancelled) */}
        {showTerminalAlert && statusReason && (
          <div className="rounded-2xl border border-menu-border bg-menu-card p-4 text-xs">
            <p className="font-semibold text-menu-text">Reason</p>
            <p className="mt-1 leading-relaxed text-menu-muted">{statusReason}</p>
          </div>
        )}

        {/* Inline cancel feedback notice */}
        {cancelNotice && (
          <div
            role="status"
            className={`rounded-2xl border px-4 py-3 text-xs ${
              cancelNotice.tone === 'success'
                ? 'border-menu-lime/40 bg-menu-lime/10 text-menu-lime'
                : cancelNotice.tone === 'info'
                  ? 'border-amber-400/35 bg-amber-950/40 text-amber-100'
                  : 'border-red-400/40 bg-red-950/50 text-red-100'
            }`}
          >
            {cancelNotice.text}
          </div>
        )}

        <dl className="grid grid-cols-1 gap-3 border-t border-menu-border pt-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-menu-subtle">Placed at (IST)</dt>
            <dd className="mt-0.5 font-mono text-menu-text">
              {createdDate ? formatIstTimestamp(createdDate) : 'Just now'}
            </dd>
          </div>
          <div>
            <dt className="text-menu-subtle">Acceptance deadline (IST)</dt>
            <dd className="mt-0.5 font-mono text-menu-text">
              {expiresDate ? formatIstTimestamp(expiresDate) : 'Within 10 minutes'}
            </dd>
          </div>
          <div>
            <dt className="text-menu-subtle">Order reference</dt>
            <dd className="mt-0.5 break-all font-mono text-[11px] text-menu-muted">{order.id}</dd>
          </div>
          <div>
            <dt className="text-menu-subtle">Payment status</dt>
            <dd className="mt-0.5 text-menu-text">
              {order.type === OrderType.DELIVERY ? 'Cash on Delivery' : 'Pay at pickup'} ·{' '}
              {order.paymentStatus === 'collected'
                ? 'Collected'
                : order.paymentStatus === 'not_collected'
                  ? 'Not collected'
                  : 'Due'}
            </dd>
          </div>
        </dl>

        {/* Actions: Call restaurant + Cancel while Pending */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {restaurant.phone && (
            <a
              href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
              className={`inline-flex min-h-10 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                showTerminalAlert
                  ? 'bg-menu-lime text-menu-canvas hover:bg-menu-lime-hover'
                  : 'border border-menu-border bg-menu-card text-menu-text hover:border-menu-subtle'
              }`}
            >
              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
              Call {restaurant.name} ({restaurant.phone})
            </a>
          )}

          {allowCancel && !cancelSheetOpen && (
            <button
              type="button"
              onClick={() => {
                setCancelNotice(null);
                setCancelSheetOpen(true);
              }}
              disabled={!isOnline}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-red-400/40 bg-red-950/40 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-950/70 disabled:opacity-50 cursor-pointer"
            >
              Cancel order
            </button>
          )}
        </div>

        {/* Inline cancel confirmation sheet (no window.confirm) */}
        {allowCancel && cancelSheetOpen && (
          <div className="rounded-2xl border border-red-400/35 bg-menu-card p-4 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-menu-text">Cancel this pending order?</h2>
              <p className="mt-1 text-xs text-menu-muted">
                Cancellation succeeds only if the restaurant has not accepted it yet and the
                acceptance deadline has not passed.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="cancel-reason" className="font-medium text-menu-muted">
                  Reason (optional)
                </label>
                <span className="font-mono text-[11px] text-menu-subtle tabular-nums">
                  {cancelReason.length}/{MAX_CANCEL_REASON_LENGTH}
                </span>
              </div>
              <textarea
                id="cancel-reason"
                value={cancelReason}
                maxLength={MAX_CANCEL_REASON_LENGTH}
                rows={2}
                placeholder="e.g. Ordered by mistake"
                onChange={(e) => setCancelReason(e.target.value.slice(0, MAX_CANCEL_REASON_LENGTH))}
                className="w-full rounded-xl border border-menu-border bg-menu-panel px-3 py-2 text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleConfirmCancel()}
                disabled={cancelling || !isOnline}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-60 cursor-pointer"
              >
                {cancelling ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Cancelling...
                  </>
                ) : (
                  'Confirm cancellation'
                )}
              </button>
              <button
                type="button"
                onClick={() => setCancelSheetOpen(false)}
                disabled={cancelling}
                className="inline-flex min-h-10 items-center justify-center rounded-full border border-menu-border bg-menu-panel px-4 text-xs font-semibold text-menu-muted hover:text-menu-text cursor-pointer"
              >
                Keep order
              </button>
            </div>
          </div>
        )}

        {/* Polling status note */}
        <p className="border-t border-menu-border/70 pt-3 text-[11px] text-menu-subtle">
          {lastCheckedAt ? (
            <>
              Last checked (IST):{' '}
              <span className="font-mono text-menu-muted">{formatIstTimestamp(lastCheckedAt)}</span>
            </>
          ) : (
            'Not checked yet.'
          )}
          {' · '}
          {isFinal
            ? 'Final state reached — auto-refresh stopped.'
            : !isOnline
              ? 'Offline — auto-refresh paused.'
              : !isPageVisible
                ? 'Tab hidden — auto-refresh paused.'
                : 'Auto-refreshes every 30 seconds.'}
        </p>
      </section>

      {/* M8: Order updated by restaurant diff card */}
      {hasOrderBeenModified(order) && order.originalItems && (
        <section className="rounded-3xl border border-amber-400/40 bg-amber-950/25 p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h2 className="font-display text-sm font-semibold text-amber-200">
                Order updated by restaurant
              </h2>
              <p className="text-amber-100/85">
                Original total{' '}
                {typeof order.originalTotal === 'number' && (
                  <span className="font-mono line-through text-amber-200/80 tabular-nums">
                    {formatInr(order.originalTotal)}
                  </span>
                )}{' '}
                → Updated total{' '}
                <span className="font-mono font-semibold text-menu-lime tabular-nums">
                  {formatInr(order.total)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowOriginalItems((prev) => !prev)}
              className="inline-flex min-h-8 items-center gap-1 rounded-full border border-amber-300/35 bg-amber-900/35 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-900/55 cursor-pointer"
            >
              {showOriginalItems ? (
                <>
                  Hide original <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                </>
              ) : (
                <>
                  View original items <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </>
              )}
            </button>
          </div>

          {showOriginalItems && (
            <ul className="divide-y divide-amber-400/20 rounded-2xl border border-amber-400/25 bg-menu-canvas/55 px-3.5 py-1">
              {order.originalItems.map((item, idx) => (
                <li
                  key={`orig-${item.itemId}-${idx}`}
                  className="flex items-start justify-between gap-3 py-2 text-amber-100/90"
                >
                  <span>
                    <span className="font-mono">{item.quantity}×</span> {item.name}
                    {item.sizeLabel ? ` (${item.sizeLabel})` : ''}
                    {item.addons.length > 0
                      ? ` · + ${item.addons.map((a) => a.label).join(', ')}`
                      : ''}
                  </span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {formatInr(item.lineTotal)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Embedded summary */}
      <section className="rounded-3xl border border-menu-border bg-menu-panel p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-menu-text">
          {order.type === OrderType.DELIVERY ? (
            <MapPin className="h-4 w-4 text-menu-lime" aria-hidden="true" />
          ) : (
            <Store className="h-4 w-4 text-menu-lime" aria-hidden="true" />
          )}
          <span>{order.type === OrderType.DELIVERY ? 'Delivery details' : 'Takeaway pickup'}</span>
        </div>

        <div className="text-xs leading-relaxed text-menu-muted space-y-0.5">
          <p className="font-medium text-menu-text">
            {order.customerName} · <span className="font-mono">{order.customerPhone}</span>
          </p>
          {order.type === OrderType.DELIVERY && order.address ? (
            <p>
              {order.address.label ? `${order.address.label}: ` : ''}
              {order.address.flatOrHouse}, {order.address.street}
              {order.address.landmark ? ` (Near ${order.address.landmark})` : ''}
            </p>
          ) : (
            <p>Collect your order directly from {restaurant.name}.</p>
          )}
        </div>

        <ul className="divide-y divide-menu-border/70 border-t border-menu-border pt-2 text-xs">
          {order.items.map((item, idx) => (
            <li
              key={`${item.itemId}-${idx}`}
              className="flex items-start justify-between gap-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="font-medium text-menu-text">
                  <span className="font-mono text-menu-lime tabular-nums">{item.quantity}×</span>{' '}
                  {item.name}
                </p>
                {(item.sizeLabel || item.addons.length > 0) && (
                  <p className="mt-0.5 text-menu-muted">
                    {[item.sizeLabel, ...item.addons.map((a) => `+ ${a.label}`)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                {item.note && (
                  <p className="mt-0.5 italic text-menu-subtle">Note: {item.note}</p>
                )}
              </div>
              <p className="shrink-0 font-mono font-semibold text-menu-text tabular-nums">
                {formatInr(item.lineTotal)}
              </p>
            </li>
          ))}
        </ul>

        <dl className="space-y-1.5 border-t border-menu-border pt-3 text-xs">
          <div className="flex justify-between">
            <dt className="text-menu-muted">Subtotal</dt>
            <dd className="font-mono text-menu-text tabular-nums">{formatInr(order.subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-menu-muted">Delivery fee</dt>
            <dd className="font-mono text-menu-text tabular-nums">
              {formatInr(order.deliveryFee)}
            </dd>
          </div>
          <div className="flex justify-between border-t border-menu-border/70 pt-2 text-sm font-semibold">
            <dt className="text-menu-text">Total</dt>
            <dd className="font-mono text-menu-lime tabular-nums">{formatInr(order.total)}</dd>
          </div>
        </dl>
      </section>

      {/* M8: Compact Changes & history audit timeline */}
      {order.statusHistory.length > 0 && (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-menu-text">
            Changes &amp; history
          </h2>
          <ol className="space-y-2 text-xs">
            {order.statusHistory.map((entry, idx) => {
              const actorLabel = entry.updatedBy === order.customerId ? 'You' : 'Restaurant';
              const ts = entry.updatedAt?.toDate?.() ?? null;
              const transitionLabel =
                entry.from === null
                  ? 'Order placed'
                  : entry.from === entry.to
                    ? 'Order updated'
                    : `${getOrderStatusLabel(entry.from)} → ${getOrderStatusLabel(entry.to)}`;
              return (
                <li
                  key={`${idx}-${entry.to}`}
                  className="rounded-xl border border-menu-border/80 bg-menu-card/60 px-3.5 py-2.5 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-menu-text">
                      {transitionLabel} ·{' '}
                      <span className="text-menu-lime">{actorLabel}</span>
                    </span>
                    {ts && (
                      <span className="font-mono text-[11px] text-menu-subtle">
                        {formatIstTimestamp(ts)}
                      </span>
                    )}
                  </div>
                  {entry.reason && (
                    <p className="text-menu-muted leading-relaxed">{entry.reason}</p>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={`/customer/${restaurant.slug}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to {restaurant.name} menu
        </Link>

        <Link
          to={`/customer/${restaurant.slug}/orders`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-muted hover:text-menu-text"
        >
          <ReceiptText className="h-4 w-4" aria-hidden="true" />
          My orders
        </Link>
      </div>
    </div>
  );
}
