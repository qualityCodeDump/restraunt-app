import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Loader2,
  MapPin,
  Phone,
  RefreshCw,
  ShieldAlert,
  Store,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { getRestaurantOrderHistory } from '../lib/firestore';
import { formatIstTimestamp } from '../lib/hours';
import { OrderType, PaymentStatus, type OrderDoc } from '../lib/models';
import { hasOrderBeenModified } from '../lib/orderUnavailable';
import {
  computeEffectiveOrderStatus,
  formatShortOrderRef,
  getLatestStatusReason,
  getOrderStatusBadgeClasses,
  getOrderStatusLabel,
} from '../lib/orderStatus';
import {
  RESTAURANT_HISTORY_STATUS_FILTERS,
  type RestaurantHistoryFilter,
} from '../lib/restaurantOrders';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

export function RestaurantHistoryPage() {
  const { claims } = useAuth();
  const restaurantId = claims.restaurantId ?? '';

  const [filter, setFilter] = useState<RestaurantHistoryFilter>('all');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadFirstPage = useCallback(
    async (activeFilter: RestaurantHistoryFilter) => {
      if (!restaurantId || claims.isDeactivated) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const page = await getRestaurantOrderHistory(restaurantId, activeFilter, null);
        setOrders(page.orders);
        setLastDoc(page.lastDoc);
        setHasMore(page.hasMore);
        setNowMs(Date.now());
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Could not load restaurant order history.';
        setError(message);
      } finally {
        setLoading(false);
      }
    },
    [claims.isDeactivated, restaurantId]
  );

  useEffect(() => {
    void loadFirstPage(filter);
  }, [filter, loadFirstPage]);

  const handleLoadMore = useCallback(async () => {
    if (!restaurantId || !lastDoc || loadingMore || claims.isDeactivated) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await getRestaurantOrderHistory(restaurantId, filter, lastDoc);
      setOrders((prev) => {
        const seen = new Set(prev.map((o) => o.id));
        return [...prev, ...page.orders.filter((o) => !seen.has(o.id))];
      });
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setNowMs(Date.now());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load more orders.';
      setError(message);
    } finally {
      setLoadingMore(false);
    }
  }, [claims.isDeactivated, filter, lastDoc, loadingMore, restaurantId]);

  if (claims.isDeactivated) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-red-400/40 bg-menu-panel p-8 space-y-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-300" aria-hidden="true" />
          <div>
            <h1 className="font-display text-xl font-semibold text-menu-text">
              Account deactivated
            </h1>
            <p className="mt-1.5 text-sm text-menu-muted">
              Your account has been deactivated and cannot view restaurant order history.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const looksLikeIndexError = error ? error.toLowerCase().includes('index') : false;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            to="/restaurant"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-menu-lime hover:text-menu-lime-hover"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to dashboard
          </Link>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-menu-text">
            Order history
          </h1>
          <p className="mt-1 text-xs text-menu-muted">
            Scoped strictly to your restaurant (<span className="font-mono">{restaurantId}</span>).
            Unanswered past-deadline pending orders show an <strong>Expired</strong> badge in{' '}
            <strong>All</strong> (computed on read, never persisted).
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadFirstPage(filter)}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* Status filter pills — intentionally NO "Expired" filter pill (lazy-computed) */}
      <nav aria-label="Order history status filter" className="flex flex-wrap gap-2">
        {RESTAURANT_HISTORY_STATUS_FILTERS.map((item) => {
          const active = filter === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setExpandedId(null);
                setFilter(item.key);
              }}
              className={`min-h-9 rounded-full border px-4 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                  : 'border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {error && (
        <section className="rounded-3xl border border-amber-400/35 bg-amber-950/35 p-5 flex items-start gap-2.5 text-xs text-amber-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="font-semibold">
              {looksLikeIndexError
                ? 'Orders composite index is missing or building'
                : 'Could not load history'}
            </p>
            <p className="mt-1 text-amber-100/80">
              {looksLikeIndexError
                ? 'Create the composite index on orders (status ASC, createdAt DESC) in Firebase Console and wait until Enabled.'
                : error}
            </p>
          </div>
        </section>
      )}

      {loading ? (
        <div className="rounded-3xl border border-menu-border bg-menu-panel p-6 flex items-center gap-2.5 text-sm text-menu-muted">
          <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
          <span>Loading order history...</span>
        </div>
      ) : orders.length === 0 ? (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-8 text-center text-sm text-menu-muted">
          No orders found for this filter.
        </section>
      ) : (
        <ul className="space-y-3">
          {orders.map((order) => {
            const effectiveStatus = computeEffectiveOrderStatus(order, nowMs);
            const isExpanded = expandedId === order.id;
            const createdDate = order.createdAt?.toDate?.() ?? null;
            const reason = getLatestStatusReason(order.statusHistory, effectiveStatus);

            return (
              <li
                key={order.id}
                className="rounded-2xl border border-menu-border bg-menu-panel overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : order.id)}
                  className="w-full p-4 text-left hover:bg-menu-card/40 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getOrderStatusBadgeClasses(
                            effectiveStatus
                          )}`}
                        >
                          {getOrderStatusLabel(effectiveStatus)}
                        </span>
                        <span className="font-mono text-xs text-menu-subtle">
                          #{formatShortOrderRef(order.id)}
                        </span>
                        <span className="text-xs font-medium text-menu-text">
                          {order.customerName}
                        </span>
                        {order.extendedOnce && (
                          <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                            Extended
                          </span>
                        )}
                        {hasOrderBeenModified(order) && (
                          <span className="inline-flex items-center rounded-full border border-menu-lime/40 bg-menu-lime/10 px-2 py-0.5 text-[10px] font-semibold text-menu-lime">
                            Modified
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-menu-muted">
                        <span>{order.type === OrderType.DELIVERY ? 'Delivery' : 'Takeaway'}</span>
                        <span>
                          Payment:{' '}
                          {order.paymentStatus === PaymentStatus.COLLECTED
                            ? 'Collected'
                            : order.paymentStatus === PaymentStatus.NOT_COLLECTED
                              ? 'Not collected'
                              : 'Due'}
                        </span>
                        {createdDate && (
                          <span className="font-mono text-[11px] text-menu-subtle">
                            {formatIstTimestamp(createdDate)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-sm font-semibold text-menu-lime tabular-nums">
                        {formatInr(order.total)}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4 text-menu-subtle" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-menu-subtle" aria-hidden="true" />
                      )}
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-menu-border bg-menu-canvas/35 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-3 text-menu-muted">
                      {order.customerPhone && (
                        <a
                          href={`tel:${order.customerPhone.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1 font-mono text-menu-lime hover:underline"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          {order.customerPhone}
                        </a>
                      )}
                      <span className="inline-flex items-center gap-1">
                        {order.type === OrderType.DELIVERY ? (
                          <MapPin className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
                        ) : (
                          <Store className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
                        )}
                        {order.type === OrderType.DELIVERY && order.address
                          ? `${order.address.flatOrHouse}, ${order.address.street}`
                          : 'Takeaway pickup'}
                      </span>
                    </div>

                    {reason && (
                      <div className="rounded-xl border border-menu-border bg-menu-panel px-3 py-2">
                        <span className="font-semibold text-menu-text">Reason: </span>
                        <span className="text-menu-muted">{reason}</span>
                      </div>
                    )}

                    {hasOrderBeenModified(order) && order.originalItems && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="rounded-xl border border-amber-400/35 bg-amber-950/25 p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-amber-200">Original order</p>
                            {typeof order.originalTotal === 'number' && (
                              <span className="font-mono line-through text-amber-200/80 tabular-nums">
                                {formatInr(order.originalTotal)}
                              </span>
                            )}
                          </div>
                          <ul className="divide-y divide-amber-400/20 text-[11px] text-amber-100/90">
                            {order.originalItems.map((item, idx) => (
                              <li key={`orig-${item.itemId}-${idx}`} className="flex justify-between gap-2 py-1">
                                <span>
                                  {item.quantity}× {item.name}
                                  {item.sizeLabel ? ` (${item.sizeLabel})` : ''}
                                </span>
                                <span className="font-mono tabular-nums">{formatInr(item.lineTotal)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="rounded-xl border border-menu-lime/35 bg-menu-lime/5 p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-menu-lime">Updated order</p>
                            <span className="font-mono font-semibold text-menu-lime tabular-nums">
                              {formatInr(order.total)}
                            </span>
                          </div>
                          <ul className="divide-y divide-menu-border/60 text-[11px] text-menu-text">
                            {order.items.map((item, idx) => (
                              <li key={`upd-${item.itemId}-${idx}`} className="flex justify-between gap-2 py-1">
                                <span>
                                  {item.quantity}× {item.name}
                                  {item.sizeLabel ? ` (${item.sizeLabel})` : ''}
                                </span>
                                <span className="font-mono tabular-nums">{formatInr(item.lineTotal)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}

                    {!hasOrderBeenModified(order) && (
                      <ul className="divide-y divide-menu-border/60 rounded-xl border border-menu-border bg-menu-panel px-3 py-1">
                        {order.items.map((item, idx) => (
                          <li
                            key={`${item.itemId}-${idx}`}
                            className="flex items-start justify-between gap-2 py-1.5"
                          >
                            <span className="text-menu-text">
                              <span className="font-mono text-menu-lime">{item.quantity}×</span>{' '}
                              {item.name}
                              {item.sizeLabel ? ` (${item.sizeLabel})` : ''}
                              {item.addons.length > 0
                                ? ` · + ${item.addons.map((a) => a.label).join(', ')}`
                                : ''}
                            </span>
                            <span className="font-mono text-menu-text tabular-nums">
                              {formatInr(item.lineTotal)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {order.statusHistory.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <p className="font-semibold text-menu-subtle">Status history</p>
                        <ul className="space-y-1 font-mono text-[11px] text-menu-muted">
                          {order.statusHistory.map((h, idx) => (
                            <li key={idx}>
                              {h.from ?? 'new'} → {h.to}
                              {h.updatedAt?.toDate?.()
                                ? ` · ${formatIstTimestamp(h.updatedAt.toDate())}`
                                : ''}
                              {h.reason ? ` · "${h.reason}"` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-menu-border bg-menu-card px-6 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
          >
            {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            Load more orders
          </button>
        </div>
      )}
    </div>
  );
}
