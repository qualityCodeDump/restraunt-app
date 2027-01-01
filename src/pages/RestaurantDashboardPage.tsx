import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Phone,
  Power,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  Store,
  UtensilsCrossed,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { ItemUnavailableSheet } from '../components/ItemUnavailableSheet';
import { useAuth } from '../hooks/useAuth';
import { hasOrderBeenModified } from '../lib/orderUnavailable';
import {
  loadSoundMutedPreference,
  playOrderAlertChime,
  saveSoundMutedPreference,
  unlockAlertAudio,
} from '../lib/alertSound';
import {
  getRestaurantActiveOrders,
  getRestaurantById,
  transitionOrderStatus,
  updateRestaurantAvailability,
} from '../lib/firestore';
import { evaluateRestaurantAvailability, formatIstTimestamp } from '../lib/hours';
import {
  OrderStatus,
  OrderType,
  PaymentStatus,
  UserRole,
  type OrderDoc,
  type RestaurantDoc,
} from '../lib/models';
import {
  POLL_INTERVAL_MS,
  formatCountdownRemaining,
  formatShortOrderRef,
  getOrderStatusBadgeClasses,
  getOrderStatusLabel,
} from '../lib/orderStatus';
import {
  ALERT_REPEAT_INTERVAL_MS,
  HEARTBEAT_INTERVAL_MS,
  MAX_STAFF_REASON_LENGTH,
  getNextFulfilmentAction,
  groupRestaurantOrders,
  sanitizeStaffReason,
} from '../lib/restaurantOrders';
import { getRoleLabel } from '../lib/roles';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

type InlineActionState =
  | {
      kind: 'reject' | 'cancel_pending' | 'cancel_active';
      orderId: string;
      fromStatus: OrderStatus;
      reason: string;
      paymentOutcome: 'unchanged' | PaymentStatus.NOT_COLLECTED | PaymentStatus.COLLECTED;
    }
  | {
      kind: 'complete';
      orderId: string;
      fromStatus: OrderStatus;
      paymentStatus: PaymentStatus.COLLECTED | PaymentStatus.NOT_COLLECTED;
    };

export function RestaurantDashboardPage() {
  const { user, claims } = useAuth();
  const restaurantId = claims.restaurantId ?? '';
  const isOwner = claims.role === UserRole.OWNER;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [isPageVisible, setIsPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [switchBusy, setSwitchBusy] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [inlineAction, setInlineAction] = useState<InlineActionState | null>(null);
  const [unavailableOrderId, setUnavailableOrderId] = useState<string | null>(null);

  // Sound / wake-lock shift state
  const [shiftStarted, setShiftStarted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => loadSoundMutedPreference());
  const [wakeLockActive, setWakeLockActive] = useState(false);

  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);
  const lastHeartbeatAtRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchDashboardData = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!restaurantId || claims.isDeactivated) return;
      const reqId = ++reqIdRef.current;
      if (!options?.silent) setRefreshing(true);
      try {
        const [freshRestaurant, activeOrders] = await Promise.all([
          getRestaurantById(restaurantId, { fromServer: true }),
          getRestaurantActiveOrders(restaurantId),
        ]);
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        setRestaurant(freshRestaurant);
        setOrders(activeOrders);
        setError(null);
        setLastCheckedAt(new Date());
        setNowMs(Date.now());
      } catch (err) {
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        const message =
          err instanceof Error ? err.message : 'Unable to load dashboard orders right now.';
        setError(message);
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [claims.isDeactivated, restaurantId]
  );

  const sendHeartbeatIfDue = useCallback(
    async (force = false) => {
      if (!restaurantId || claims.isDeactivated || !isOnline || !isPageVisible) return;
      const now = Date.now();
      if (!force && now - lastHeartbeatAtRef.current < HEARTBEAT_INTERVAL_MS - 2000) {
        return;
      }
      lastHeartbeatAtRef.current = now;
      try {
        await updateRestaurantAvailability(restaurantId, { sendHeartbeat: true });
        const fresh = await getRestaurantById(restaurantId, { fromServer: true });
        if (mountedRef.current && fresh) {
          setRestaurant(fresh);
          setNowMs(Date.now());
        }
      } catch {
        // Non-fatal: pause state accurately reflects stale deviceLastSeenAt
      }
    },
    [claims.isDeactivated, isOnline, isPageVisible, restaurantId]
  );

  // Initial load + initial heartbeat
  useEffect(() => {
    if (!restaurantId || claims.isDeactivated) {
      setLoading(false);
      return;
    }
    void fetchDashboardData({ silent: true });
    void sendHeartbeatIfDue(true);
  }, [claims.isDeactivated, fetchDashboardData, restaurantId, sendHeartbeatIfDue]);

  // 1-second local countdown tick (0 Firestore reads)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Visibility & online/offline event listeners
  useEffect(() => {
    const onVisibility = () => {
      const visible = document.visibilityState !== 'hidden';
      setIsPageVisible(visible);
      if (visible && !claims.isDeactivated && restaurantId) {
        setNowMs(Date.now());
        void fetchDashboardData({ silent: true });
        void sendHeartbeatIfDue(true);
      }
    };
    const onOnline = () => {
      setIsOnline(true);
      if (!claims.isDeactivated && restaurantId) {
        void fetchDashboardData({ silent: true });
        void sendHeartbeatIfDue(true);
      }
    };
    const onOffline = () => {
      setIsOnline(false);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [claims.isDeactivated, fetchDashboardData, restaurantId, sendHeartbeatIfDue]);

  // 30-second order polling (paused when hidden or offline)
  useEffect(() => {
    if (!restaurantId || claims.isDeactivated || !isOnline || !isPageVisible) return;
    const timer = window.setInterval(() => {
      void fetchDashboardData({ silent: true });
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [claims.isDeactivated, fetchDashboardData, isOnline, isPageVisible, restaurantId]);

  // 60-second heartbeat (paused when hidden or offline)
  useEffect(() => {
    if (!restaurantId || claims.isDeactivated || !isOnline || !isPageVisible) return;
    const timer = window.setInterval(() => {
      void sendHeartbeatIfDue(false);
    }, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [claims.isDeactivated, isOnline, isPageVisible, restaurantId, sendHeartbeatIfDue]);

  const grouped = useMemo(() => groupRestaurantOrders(orders, nowMs), [orders, nowMs]);

  const availability = useMemo(
    () => (restaurant ? evaluateRestaurantAvailability(restaurant, new Date(nowMs)) : null),
    [nowMs, restaurant]
  );

  // Repeating Web Audio chime while any non-expired pending order exists
  useEffect(() => {
    if (grouped.pendingActive.length === 0 || !audioUnlocked || muted) {
      return;
    }
    playOrderAlertChime();
    const timer = window.setInterval(() => {
      playOrderAlertChime();
    }, ALERT_REPEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [audioUnlocked, grouped.pendingActive.length, muted]);

  const handleStartReceiving = useCallback(async () => {
    const unlocked = await unlockAlertAudio();
    setShiftStarted(true);
    setAudioUnlocked(unlocked);
    if (unlocked && !muted) {
      playOrderAlertChime();
    }
    // Best-effort screen Wake Lock (silently ignored when unsupported)
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: 'screen') => Promise<unknown> };
      };
      if (nav.wakeLock) {
        await nav.wakeLock.request('screen');
        if (mountedRef.current) setWakeLockActive(true);
      }
    } catch {
      if (mountedRef.current) setWakeLockActive(false);
    }
    await sendHeartbeatIfDue(true);
    await fetchDashboardData({ silent: false });
  }, [fetchDashboardData, muted, sendHeartbeatIfDue]);

  const handleToggleMute = useCallback(async () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    saveSoundMutedPreference(nextMuted);
    if (!nextMuted && !audioUnlocked) {
      const unlocked = await unlockAlertAudio();
      setAudioUnlocked(unlocked);
      if (unlocked) playOrderAlertChime();
    }
  }, [audioUnlocked, muted]);

  const handleToggleOpenSwitch = useCallback(async () => {
    if (!restaurant || !isOnline || switchBusy || claims.isDeactivated) return;
    setSwitchBusy(true);
    setNotice(null);
    const nextOpen = !restaurant.isOpen;
    try {
      await updateRestaurantAvailability(restaurant.id, {
        isOpen: nextOpen,
        sendHeartbeat: true,
      });
      lastHeartbeatAtRef.current = Date.now();
      const fresh = await getRestaurantById(restaurant.id, { fromServer: true });
      if (mountedRef.current && fresh) {
        setRestaurant(fresh);
        setNotice({
          tone: 'success',
          text: nextOpen
            ? 'Online ordering switch turned ON.'
            : 'Online ordering switch turned OFF. New orders are paused.',
        });
      }
    } catch {
      if (mountedRef.current) {
        setNotice({
          tone: 'error',
          text: 'Could not update the online ordering switch. Check permissions and connection.',
        });
      }
    } finally {
      if (mountedRef.current) setSwitchBusy(false);
    }
  }, [claims.isDeactivated, isOnline, restaurant, switchBusy]);

  const runTransition = useCallback(
    async (
      orderId: string,
      fromStatus: OrderStatus,
      targetStatus: OrderStatus,
      options?: { reason?: string; paymentStatus?: PaymentStatus }
    ) => {
      if (!user || !restaurantId || claims.isDeactivated) return;
      if (!isOnline) {
        setNotice({
          tone: 'error',
          text: 'You are offline. Reconnect before updating order status.',
        });
        return;
      }

      setBusyOrderId(orderId);
      setNotice(null);
      try {
        const outcome = await transitionOrderStatus(
          restaurantId,
          orderId,
          user.uid,
          fromStatus,
          targetStatus,
          options
        );

        if (outcome.status === 'updated') {
          setInlineAction(null);
          setNotice({
            tone: 'success',
            text: `Order #${formatShortOrderRef(orderId)} updated to ${getOrderStatusLabel(
              outcome.newStatus
            )}.`,
          });
        } else if (outcome.status === 'stale_state') {
          setInlineAction(null);
          setNotice({
            tone: 'info',
            text: `Order #${formatShortOrderRef(orderId)} was already changed to ${getOrderStatusLabel(
              outcome.currentStatus
            )} (first write wins).`,
          });
        } else if (outcome.status === 'expired') {
          setInlineAction(null);
          setNotice({
            tone: 'info',
            text: `Order #${formatShortOrderRef(
              orderId
            )} cannot be accepted because its acceptance deadline has passed.`,
          });
        } else if (outcome.status === 'invalid') {
          setNotice({ tone: 'error', text: outcome.message });
        } else if (outcome.status === 'permission_denied') {
          setInlineAction(null);
          setNotice({
            tone: 'error',
            text: 'Action denied by Security Rules (order expired, changed concurrently, or account deactivated). Refreshed latest state.',
          });
        } else {
          setInlineAction(null);
          setNotice({ tone: 'error', text: 'Order was not found.' });
        }

        await fetchDashboardData({ silent: true });
      } catch {
        setNotice({
          tone: 'error',
          text: 'Could not save order update right now. Check your connection and try again.',
        });
      } finally {
        if (mountedRef.current) setBusyOrderId(null);
      }
    },
    [claims.isDeactivated, fetchDashboardData, isOnline, restaurantId, user]
  );

  // Defense-in-depth deactivated refusal (mirrors firestore.rules isActiveUser())
  if (claims.isDeactivated) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-red-400/40 bg-menu-panel p-8 space-y-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-300" aria-hidden="true" />
          <div>
            <h1 className="font-display text-xl font-semibold text-menu-text">
              Account deactivated
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-menu-muted">
              Your staff/owner account has been deactivated and cannot view or update restaurant
              orders. Contact the restaurant owner or platform admin to restore access.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <div className="rounded-3xl border border-menu-border bg-menu-panel p-6 flex items-center gap-2.5 text-sm text-menu-muted">
        <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
        <span>Loading restaurant dashboard...</span>
      </div>
    );
  }

  const lastSeenDate = restaurant?.deviceLastSeenAt?.toDate?.() ?? null;
  const looksLikeIndexError = error ? error.toLowerCase().includes('index') : false;

  const renderOrderDetails = (order: OrderDoc) => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
        <div className="space-y-1 min-w-0">
          <p className="font-semibold text-menu-text flex flex-wrap items-center gap-2">
            <span>{order.customerName}</span>
            {order.customerPhone && (
              <a
                href={`tel:${order.customerPhone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1 rounded-full border border-menu-border bg-menu-canvas/70 px-2.5 py-0.5 font-mono text-[11px] font-medium text-menu-lime hover:border-menu-lime/60"
              >
                <Phone className="h-3 w-3" aria-hidden="true" />
                {order.customerPhone}
              </a>
            )}
          </p>
          <p className="text-menu-muted flex items-start gap-1.5">
            {order.type === OrderType.DELIVERY ? (
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-menu-lime" aria-hidden="true" />
            ) : (
              <Store className="mt-0.5 h-3.5 w-3.5 shrink-0 text-menu-lime" aria-hidden="true" />
            )}
            <span>
              {order.type === OrderType.DELIVERY && order.address
                ? `Delivery: ${order.address.label ? `${order.address.label} — ` : ''}${order.address.flatOrHouse}, ${order.address.street}${order.address.landmark ? ` (Near ${order.address.landmark})` : ''}`
                : 'Takeaway pickup'}
            </span>
          </p>
        </div>

        <div className="text-right shrink-0">
          <p className="font-mono text-base font-semibold text-menu-lime tabular-nums">
            {formatInr(order.total)}
          </p>
          <p className="text-[11px] text-menu-subtle">
            {order.type === OrderType.DELIVERY ? 'COD' : 'Pay at pickup'} ·{' '}
            {order.paymentStatus === PaymentStatus.COLLECTED
              ? 'Collected'
              : order.paymentStatus === PaymentStatus.NOT_COLLECTED
                ? 'Not collected'
                : 'Due'}
          </p>
        </div>
      </div>

      <ul className="divide-y divide-menu-border/60 rounded-2xl border border-menu-border bg-menu-canvas/45 px-3.5 py-1 text-xs">
        {order.items.map((item, idx) => (
          <li key={`${item.itemId}-${idx}`} className="flex items-start justify-between gap-3 py-2">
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
                <p className="mt-0.5 italic text-amber-200/90">Note: {item.note}</p>
              )}
            </div>
            <span className="shrink-0 font-mono text-menu-text tabular-nums">
              {formatInr(item.lineTotal)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  const renderInlineActionSheet = (order: OrderDoc) => {
    if (!inlineAction || inlineAction.orderId !== order.id) return null;
    const isBusy = busyOrderId === order.id;

    if (inlineAction.kind === 'complete') {
      return (
        <div className="mt-3 rounded-2xl border border-menu-lime/40 bg-menu-canvas/70 p-4 space-y-3">
          <p className="text-xs font-semibold text-menu-text">
            Record cash outcome before completing #{formatShortOrderRef(order.id)}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                setInlineAction({ ...inlineAction, paymentStatus: PaymentStatus.COLLECTED })
              }
              className={`min-h-10 rounded-full border px-4 text-xs font-semibold cursor-pointer ${
                inlineAction.paymentStatus === PaymentStatus.COLLECTED
                  ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                  : 'border-menu-border bg-menu-card text-menu-text'
              }`}
            >
              Cash collected
            </button>
            <button
              type="button"
              onClick={() =>
                setInlineAction({ ...inlineAction, paymentStatus: PaymentStatus.NOT_COLLECTED })
              }
              className={`min-h-10 rounded-full border px-4 text-xs font-semibold cursor-pointer ${
                inlineAction.paymentStatus === PaymentStatus.NOT_COLLECTED
                  ? 'border-amber-400 bg-amber-950 text-amber-200'
                  : 'border-menu-border bg-menu-card text-menu-text'
              }`}
            >
              Not collected
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isBusy || !isOnline}
              onClick={() =>
                void runTransition(order.id, inlineAction.fromStatus, OrderStatus.COMPLETED, {
                  paymentStatus: inlineAction.paymentStatus,
                })
              }
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-menu-lime px-5 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
            >
              {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              Confirm complete
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setInlineAction(null)}
              className="min-h-11 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-muted hover:text-menu-text cursor-pointer"
            >
              Back
            </button>
          </div>
        </div>
      );
    }

    const reasonTrimmed = sanitizeStaffReason(inlineAction.reason);
    const title =
      inlineAction.kind === 'reject'
        ? 'Reject order (reason required)'
        : 'Cancel order (reason required)';
    const targetStatus =
      inlineAction.kind === 'reject' ? OrderStatus.REJECTED : OrderStatus.CANCELLED;

    return (
      <div className="mt-3 rounded-2xl border border-red-400/40 bg-menu-canvas/70 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <label htmlFor={`reason-${order.id}`} className="font-semibold text-red-200">
            {title}
          </label>
          <span className="font-mono text-[11px] text-menu-subtle tabular-nums">
            {inlineAction.reason.length}/{MAX_STAFF_REASON_LENGTH}
          </span>
        </div>
        <textarea
          id={`reason-${order.id}`}
          rows={2}
          maxLength={MAX_STAFF_REASON_LENGTH}
          value={inlineAction.reason}
          placeholder={
            inlineAction.kind === 'reject'
              ? 'e.g. Kitchen closing soon / item unavailable'
              : 'e.g. Customer unreachable / refused delivery'
          }
          onChange={(e) =>
            setInlineAction({
              ...inlineAction,
              reason: e.target.value.slice(0, MAX_STAFF_REASON_LENGTH),
            })
          }
          className="w-full rounded-xl border border-menu-border bg-menu-panel px-3 py-2 text-xs text-menu-text placeholder:text-menu-subtle focus:border-red-400 focus:outline-none"
        />

        {inlineAction.kind === 'cancel_active' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-menu-subtle">Payment outcome:</span>
            {(['unchanged', PaymentStatus.NOT_COLLECTED, PaymentStatus.COLLECTED] as const).map(
              (opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setInlineAction({ ...inlineAction, paymentOutcome: opt })}
                  className={`min-h-8 rounded-full border px-3 text-[11px] font-semibold cursor-pointer ${
                    inlineAction.paymentOutcome === opt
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

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isBusy || !isOnline || reasonTrimmed.length === 0}
            onClick={() =>
              void runTransition(order.id, inlineAction.fromStatus, targetStatus, {
                reason: reasonTrimmed,
                ...(inlineAction.kind === 'cancel_active' &&
                inlineAction.paymentOutcome !== 'unchanged'
                  ? { paymentStatus: inlineAction.paymentOutcome }
                  : {}),
              })
            }
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
          >
            {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            {inlineAction.kind === 'reject' ? 'Confirm Reject' : 'Confirm Cancel'}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setInlineAction(null)}
            className="min-h-11 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-muted hover:text-menu-text cursor-pointer"
          >
            Back
          </button>
        </div>
      </div>
    );
  };

  const renderActiveCard = (order: OrderDoc) => {
    const nextAction = getNextFulfilmentAction(order);
    const isBusy = busyOrderId === order.id;

    return (
      <article
        key={order.id}
        className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getOrderStatusBadgeClasses(
                order.status
              )}`}
            >
              {getOrderStatusLabel(order.status)}
            </span>
            <span className="font-mono text-xs text-menu-subtle">
              #{formatShortOrderRef(order.id)}
            </span>
            <span className="text-[11px] text-menu-muted">
              {order.type === OrderType.DELIVERY ? 'Delivery' : 'Takeaway'}
            </span>
            {order.extendedOnce && (
              <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                Extended (+10 min)
              </span>
            )}
            {hasOrderBeenModified(order) && (
              <span className="inline-flex items-center rounded-full border border-menu-lime/40 bg-menu-lime/10 px-2 py-0.5 text-[10px] font-semibold text-menu-lime">
                Modified
              </span>
            )}
          </div>
          {order.createdAt?.toDate?.() && (
            <span className="font-mono text-[11px] text-menu-subtle">
              {formatIstTimestamp(order.createdAt.toDate())}
            </span>
          )}
        </div>

        {renderOrderDetails(order)}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {nextAction && (
            <button
              type="button"
              disabled={isBusy || !isOnline}
              onClick={() => {
                if (nextAction.requiresPayment) {
                  setInlineAction({
                    kind: 'complete',
                    orderId: order.id,
                    fromStatus: order.status,
                    paymentStatus: PaymentStatus.COLLECTED,
                  });
                } else {
                  void runTransition(order.id, order.status, nextAction.targetStatus);
                }
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-menu-lime px-5 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {nextAction.label}
            </button>
          )}

          {order.status === OrderStatus.ACCEPTED && (
            <button
              type="button"
              disabled={isBusy || !isOnline}
              onClick={() => {
                setInlineAction(null);
                setUnavailableOrderId((prev) => (prev === order.id ? null : order.id));
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-amber-400/45 bg-amber-950/40 px-4 text-xs font-semibold text-amber-200 hover:bg-amber-950/70 disabled:opacity-60 cursor-pointer"
            >
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Item unavailable
            </button>
          )}

          <button
            type="button"
            disabled={isBusy || !isOnline}
            onClick={() => {
              setUnavailableOrderId(null);
              setInlineAction({
                kind: 'cancel_active',
                orderId: order.id,
                fromStatus: order.status,
                reason: '',
                paymentOutcome: PaymentStatus.NOT_COLLECTED,
              });
            }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-red-400/40 bg-red-950/35 px-4 text-xs font-semibold text-red-200 hover:bg-red-950/65 disabled:opacity-60 cursor-pointer"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </button>
        </div>

        {renderInlineActionSheet(order)}

        {order.status === OrderStatus.ACCEPTED && unavailableOrderId === order.id && user && (
          <ItemUnavailableSheet
            restaurantId={restaurantId}
            order={order}
            actorUid={user.uid}
            isOnline={isOnline}
            nowMs={nowMs}
            onClose={() => setUnavailableOrderId(null)}
            onOrderChanged={(nextNotice) => {
              setNotice(nextNotice);
              void fetchDashboardData({ silent: true });
            }}
          />
        )}
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Sticky top operational status bar */}
      <section className="sticky top-0 z-20 -mx-4 border-b border-menu-border bg-menu-canvas/95 px-4 py-4 backdrop-blur-md sm:-mx-6 sm:px-6 sm:rounded-3xl sm:border sm:top-2">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl font-semibold tracking-tight text-menu-text">
                {restaurant?.name || 'Restaurant Dashboard'}
              </h1>
              <span className="rounded-full border border-menu-border bg-menu-card px-2.5 py-0.5 font-mono text-[11px] font-medium text-menu-lime">
                {getRoleLabel(claims)}
              </span>
              {availability && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    availability.canOrder
                      ? 'bg-menu-lime/15 text-menu-lime border border-menu-lime/35'
                      : 'bg-amber-950/70 text-amber-300 border border-amber-400/35'
                  }`}
                >
                  {isOnline ? (
                    <Wifi className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <WifiOff className="h-3 w-3" aria-hidden="true" />
                  )}
                  {availability.headline}
                </span>
              )}
            </div>

            {availability && (
              <p className="text-xs text-menu-muted">
                {availability.detail}{' '}
                {lastSeenDate && (
                  <span className="font-mono text-[11px] text-menu-subtle">
                    · Last seen {formatIstTimestamp(lastSeenDate)}
                  </span>
                )}
              </p>
            )}

            <p className="text-[11px] text-amber-200/80">
              Keep this tab visible during service — heartbeat pauses when hidden/offline and
              auto-pause blocks new orders after ~3 min. Existing Pending/Active orders stay
              actionable.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!restaurant || switchBusy || !isOnline}
              onClick={() => void handleToggleOpenSwitch()}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                restaurant?.isOpen
                  ? 'bg-menu-lime text-menu-canvas hover:bg-menu-lime-hover'
                  : 'border border-amber-400/45 bg-amber-950/60 text-amber-200 hover:bg-amber-950'
              }`}
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              {switchBusy ? 'Saving...' : restaurant?.isOpen ? 'Ordering ON' : 'Ordering OFF'}
            </button>

            <button
              type="button"
              onClick={() => void handleToggleMute()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3.5 text-xs font-semibold text-menu-text hover:border-menu-subtle cursor-pointer"
              aria-label={muted ? 'Unmute order alerts' : 'Mute order alerts'}
            >
              {muted ? (
                <BellOff className="h-3.5 w-3.5 text-menu-subtle" aria-hidden="true" />
              ) : (
                <Bell className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
              )}
              {muted ? 'Muted' : 'Sound'}
            </button>

            <button
              type="button"
              disabled={refreshing || !isOnline}
              onClick={() => void fetchDashboardData({ silent: false })}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3.5 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>

            <Link
              to="/restaurant/menu"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-text hover:border-menu-lime/60"
            >
              <UtensilsCrossed className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
              Menu
            </Link>

            <Link
              to="/restaurant/history"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-text hover:border-menu-lime/60"
            >
              <ReceiptText className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
              History
            </Link>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-menu-border/70 pt-2.5 text-[11px] text-menu-subtle">
          <span>
            {lastCheckedAt
              ? `Last checked: ${formatIstTimestamp(lastCheckedAt)}`
              : 'Waiting for first check...'}
            {' · '}
            {!isOnline
              ? 'Offline — updates & heartbeat paused'
              : !isPageVisible
                ? 'Tab hidden — polling & heartbeat paused'
                : '30s polling · 60s heartbeat active'}
            {wakeLockActive ? ' · Screen awake' : ''}
          </span>
          <span className="font-mono">
            Pending: {grouped.pendingActive.length} · Active:{' '}
            {grouped.preparing.length + grouped.ready.length + grouped.outForDelivery.length}
          </span>
        </div>
      </section>

      {/* Prominent Start receiving orders / audio unlock prompt */}
      {!shiftStarted && (
        <section className="rounded-3xl border border-menu-lime/40 bg-menu-panel p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h2 className="text-sm font-semibold text-menu-text">Start receiving orders</h2>
            <p className="text-xs text-menu-muted">
              Browsers block sound alerts until you interact. Click once to play a test chime,
              enable repeating incoming alerts, and refresh device presence.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleStartReceiving()}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-menu-lime px-6 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover cursor-pointer"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            Start receiving orders
          </button>
        </section>
      )}

      {/* Offline warning */}
      {!isOnline && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-100"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <p>
            You are offline. Order actions are disabled and are never queued. Reconnect to view
            the latest state before accepting or rejecting.
          </p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 text-xs ${
            notice.tone === 'success'
              ? 'border-menu-lime/40 bg-menu-lime/10 text-menu-lime'
              : notice.tone === 'info'
                ? 'border-amber-400/35 bg-amber-950/40 text-amber-100'
                : 'border-red-400/40 bg-red-950/50 text-red-100'
          }`}
        >
          {notice.text}
        </div>
      )}

      {error && (
        <section className="rounded-3xl border border-amber-400/35 bg-amber-950/35 p-5 flex items-start gap-2.5 text-xs text-amber-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="font-semibold">
              {looksLikeIndexError
                ? 'Orders composite index is missing or building'
                : 'Could not refresh active orders'}
            </p>
            <p className="mt-1 text-amber-100/80">
              {looksLikeIndexError
                ? 'Create the composite index on orders (status ASC, createdAt DESC) in Firebase Console and wait until Enabled.'
                : error}
            </p>
          </div>
        </section>
      )}

      {/* Pending incoming orders pinned at top */}
      <section className="space-y-3" aria-labelledby="heading-pending">
        <div className="flex items-center justify-between gap-2">
          <h2 id="heading-pending" className="font-display text-lg font-semibold text-menu-text">
            Incoming Pending ({grouped.pendingActive.length})
          </h2>
          {grouped.pendingActive.length > 0 && audioUnlocked && !muted && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-950/80 border border-amber-400/35 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
              <Bell className="h-3 w-3" aria-hidden="true" />
              Alert active
            </span>
          )}
        </div>

        {grouped.pendingActive.length === 0 ? (
          <div className="rounded-3xl border border-menu-border bg-menu-panel p-6 text-xs text-menu-muted">
            No incoming pending orders right now.
          </div>
        ) : (
          <div className="space-y-4">
            {grouped.pendingActive.map((order) => {
              const countdown = formatCountdownRemaining(order.expiresAt, nowMs);
              const isBusy = busyOrderId === order.id;
              return (
                <article
                  key={order.id}
                  className="rounded-3xl border-2 border-amber-400/70 bg-menu-panel p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-950/80 border border-amber-400/40 px-3 py-0.5 text-xs font-semibold text-amber-300">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        Pending
                      </span>
                      <span className="font-mono text-xs text-menu-subtle">
                        #{formatShortOrderRef(order.id)}
                      </span>
                      {countdown && (
                        <span className="rounded-full bg-menu-canvas border border-amber-400/40 px-2.5 py-0.5 font-mono text-xs font-bold text-amber-300 tabular-nums">
                          {countdown} left
                        </span>
                      )}
                      {order.extendedOnce && (
                        <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                          Extended (+10 min)
                        </span>
                      )}
                      {hasOrderBeenModified(order) && (
                        <span className="inline-flex items-center rounded-full border border-menu-lime/40 bg-menu-lime/10 px-2 py-0.5 text-[10px] font-semibold text-menu-lime">
                          Modified
                        </span>
                      )}
                    </div>
                    {order.createdAt?.toDate?.() && (
                      <span className="font-mono text-[11px] text-menu-subtle">
                        {formatIstTimestamp(order.createdAt.toDate())}
                      </span>
                    )}
                  </div>

                  {renderOrderDetails(order)}

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={isBusy || !isOnline}
                      onClick={() =>
                        void runTransition(order.id, OrderStatus.PENDING, OrderStatus.ACCEPTED)
                      }
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-menu-lime px-6 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      )}
                      Accept
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || !isOnline}
                      onClick={() =>
                        setInlineAction({
                          kind: 'reject',
                          orderId: order.id,
                          fromStatus: OrderStatus.PENDING,
                          reason: '',
                          paymentOutcome: 'unchanged',
                        })
                      }
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-red-400/45 bg-red-950/45 px-5 text-xs font-semibold text-red-200 hover:bg-red-950/75 disabled:opacity-60 cursor-pointer"
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      Reject
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || !isOnline}
                      onClick={() => {
                        setInlineAction(null);
                        setUnavailableOrderId((prev) => (prev === order.id ? null : order.id));
                      }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-amber-400/45 bg-amber-950/40 px-4 text-xs font-semibold text-amber-200 hover:bg-amber-950/70 disabled:opacity-60 cursor-pointer"
                    >
                      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Item unavailable
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || !isOnline}
                      onClick={() => {
                        setUnavailableOrderId(null);
                        setInlineAction({
                          kind: 'cancel_pending',
                          orderId: order.id,
                          fromStatus: OrderStatus.PENDING,
                          reason: '',
                          paymentOutcome: 'unchanged',
                        });
                      }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-muted hover:text-menu-text disabled:opacity-60 cursor-pointer"
                    >
                      Cancel (reason required)
                    </button>
                  </div>

                  {renderInlineActionSheet(order)}

                  {unavailableOrderId === order.id && user && (
                    <ItemUnavailableSheet
                      restaurantId={restaurantId}
                      order={order}
                      actorUid={user.uid}
                      isOnline={isOnline}
                      nowMs={nowMs}
                      onClose={() => setUnavailableOrderId(null)}
                      onOrderChanged={(nextNotice) => {
                        setNotice(nextNotice);
                        void fetchDashboardData({ silent: true });
                      }}
                    />
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Lazy-expired pending orders (cannot be accepted; clearly labelled) */}
      {grouped.pendingExpired.length > 0 && (
        <section className="space-y-3" aria-labelledby="heading-expired">
          <h2 id="heading-expired" className="font-display text-base font-semibold text-amber-300">
            Expired — Past Acceptance Deadline ({grouped.pendingExpired.length})
          </h2>
          <div className="space-y-3">
            {grouped.pendingExpired.map((order) => (
              <article
                key={order.id}
                className="rounded-3xl border border-amber-400/35 bg-menu-panel/70 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-950/70 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                      Expired
                    </span>
                    <span className="font-mono text-xs text-menu-subtle">
                      #{formatShortOrderRef(order.id)}
                    </span>
                  </div>
                  <span className="text-[11px] text-amber-200/80">
                    Cannot be accepted (deadline passed)
                  </span>
                </div>
                {renderOrderDetails(order)}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled
                    className="min-h-10 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-subtle opacity-60 cursor-not-allowed"
                  >
                    Accept blocked (Expired)
                  </button>
                  <button
                    type="button"
                    disabled={!isOnline || busyOrderId === order.id}
                    onClick={() =>
                      setInlineAction({
                        kind: 'cancel_pending',
                        orderId: order.id,
                        fromStatus: OrderStatus.PENDING,
                        reason: '',
                        paymentOutcome: 'unchanged',
                      })
                    }
                    className="min-h-10 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-muted hover:text-menu-text cursor-pointer"
                  >
                    Close with reason
                  </button>
                </div>
                {renderInlineActionSheet(order)}
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Active orders grouped by status */}
      <section className="space-y-6" aria-labelledby="heading-active">
        <h2 id="heading-active" className="font-display text-lg font-semibold text-menu-text">
          Active Orders
        </h2>

        <div className="space-y-5">
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-menu-lime">
              Preparing ({grouped.preparing.length})
            </h3>
            {grouped.preparing.length === 0 ? (
              <p className="rounded-2xl border border-menu-border bg-menu-panel p-4 text-xs text-menu-subtle">
                No orders currently preparing.
              </p>
            ) : (
              grouped.preparing.map(renderActiveCard)
            )}
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-menu-lime">
              Ready for Pickup — Takeaway ({grouped.ready.length})
            </h3>
            {grouped.ready.length === 0 ? (
              <p className="rounded-2xl border border-menu-border bg-menu-panel p-4 text-xs text-menu-subtle">
                No takeaway orders waiting for pickup.
              </p>
            ) : (
              grouped.ready.map(renderActiveCard)
            )}
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-menu-lime">
              On the Way — Delivery ({grouped.outForDelivery.length})
            </h3>
            {grouped.outForDelivery.length === 0 ? (
              <p className="rounded-2xl border border-menu-border bg-menu-panel p-4 text-xs text-menu-subtle">
                No delivery orders currently out for delivery.
              </p>
            ) : (
              grouped.outForDelivery.map(renderActiveCard)
            )}
          </div>
        </div>
      </section>

      {/* Role-aware future module summary (no write access yet) */}
      <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 text-xs text-menu-muted space-y-1.5">
        <p className="font-semibold text-menu-text">
          {isOwner ? 'Owner tools' : 'Staff permissions'}
        </p>
        <p className="leading-relaxed">
          {isOwner
            ? 'Menu & price editing is live on Menu (/restaurant/menu). Item unavailable outcome handling arrives in Milestone M8; delivery settings, staff access, and data export arrive in Milestone M9+.'
            : 'Staff accounts can handle orders, toggle ordering ON/OFF, view history, and mark items Sold out / Available on Menu (/restaurant/menu). Price/menu editing, delivery settings, staff management, and exports are owner-only.'}
        </p>
      </section>
    </div>
  );
}
