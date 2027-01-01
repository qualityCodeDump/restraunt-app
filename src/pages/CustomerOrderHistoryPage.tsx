import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  Clock,
  Loader2,
  MapPin,
  ReceiptText,
  RefreshCw,
  Store,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { getCustomerOrderHistory, getRestaurantBySlug } from '../lib/firestore';
import { formatIstTimestamp } from '../lib/hours';
import { OrderType, type OrderDoc, type RestaurantDoc } from '../lib/models';
import { hasOrderBeenModified } from '../lib/orderUnavailable';
import {
  computeEffectiveOrderStatus,
  formatShortOrderRef,
  getOrderStatusBadgeClasses,
  getOrderStatusLabel,
} from '../lib/orderStatus';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

export function CustomerOrderHistoryPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { user, authReady, authBusy, signInGoogle } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadFirstPage = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const foundRestaurant = await getRestaurantBySlug(slug);
      if (!foundRestaurant) {
        setRestaurant(null);
        setOrders([]);
        setLastDoc(null);
        setHasMore(false);
        setError('Restaurant not found.');
        return;
      }
      setRestaurant(foundRestaurant);

      const page = await getCustomerOrderHistory(foundRestaurant.id, user.uid, null);
      setOrders(page.orders);
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setNowMs(Date.now());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load your orders right now.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [slug, user]);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setLoading(false);
      setOrders([]);
      setLastDoc(null);
      setHasMore(false);
      return;
    }
    void loadFirstPage();
  }, [authReady, loadFirstPage, user]);

  const handleLoadMore = useCallback(async () => {
    if (!user || !restaurant || !lastDoc || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await getCustomerOrderHistory(restaurant.id, user.uid, lastDoc);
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
  }, [lastDoc, loadingMore, restaurant, user]);

  if (!authReady || loading) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-6 flex items-center gap-2.5 text-sm text-menu-muted">
        <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
        <span>Loading your orders...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8 space-y-4">
        <div className="flex items-center gap-2 text-menu-lime">
          <ReceiptText className="h-5 w-5" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wide">Order history</span>
        </div>
        <h1 className="font-display text-xl font-semibold text-menu-text">
          Sign in to view your orders
        </h1>
        <p className="text-sm text-menu-muted">
          Order history is private to your Google account and scoped strictly to this restaurant.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => void signInGoogle()}
            disabled={authBusy}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-menu-lime px-6 text-sm font-semibold text-menu-canvas hover:bg-menu-lime-hover disabled:opacity-60 cursor-pointer"
          >
            {authBusy ? 'Signing in...' : 'Continue with Google'}
          </button>
          <Link
            to={`/customer/${slug}`}
            className="inline-flex min-h-11 items-center gap-1.5 px-3 text-sm font-medium text-menu-muted hover:text-menu-text"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to menu
          </Link>
        </div>
      </section>
    );
  }

  const looksLikeIndexError = error ? error.toLowerCase().includes('index') : false;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            to={`/customer/${restaurant?.slug ?? slug}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-menu-lime hover:text-menu-lime-hover"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to {restaurant?.name ?? 'menu'}
          </Link>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-menu-text">
            Your orders
          </h1>
          <p className="mt-1 text-xs text-menu-muted">
            Showing orders placed with{' '}
            <strong className="text-menu-text">{restaurant?.name ?? slug}</strong> only.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadFirstPage()}
          disabled={loading}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-4 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error && (
        <section className="rounded-3xl border border-amber-400/35 bg-amber-950/35 p-5 space-y-2">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-100">
                {looksLikeIndexError
                  ? 'Order history index is missing or building'
                  : 'Could not load order history'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
                {looksLikeIndexError
                  ? 'Create the composite index on orders (customerId ASC, createdAt DESC) in Firebase Console and wait until Enabled.'
                  : error}
              </p>
            </div>
          </div>
        </section>
      )}

      {!error && orders.length === 0 ? (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-8 text-center space-y-3">
          <Clock className="mx-auto h-7 w-7 text-menu-subtle" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold text-menu-text">No orders yet</h2>
          <p className="text-sm text-menu-muted">
            When you place an order with {restaurant?.name ?? 'this restaurant'}, it will appear
            here.
          </p>
          <Link
            to={`/customer/${restaurant?.slug ?? slug}`}
            className="mt-2 inline-flex min-h-11 items-center justify-center rounded-full bg-menu-lime px-6 text-sm font-semibold text-menu-canvas hover:bg-menu-lime-hover"
          >
            Browse menu
          </Link>
        </section>
      ) : (
        <ul className="space-y-3">
          {orders.map((order) => {
            const effectiveStatus = computeEffectiveOrderStatus(order, nowMs);
            const createdDate = order.createdAt?.toDate?.() ?? null;
            const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
            const shortRef = formatShortOrderRef(order.id);
            const detailPath = `/customer/${restaurant?.slug ?? slug}/orders/${order.id}`;

            return (
              <li key={order.id}>
                <Link
                  to={detailPath}
                  className="group block rounded-2xl border border-menu-border bg-menu-panel p-4 transition-colors hover:border-menu-lime/45"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getOrderStatusBadgeClasses(
                            effectiveStatus
                          )}`}
                        >
                          {getOrderStatusLabel(effectiveStatus)}
                        </span>
                        <span className="font-mono text-xs text-menu-subtle">#{shortRef}</span>
                        {hasOrderBeenModified(order) && (
                          <span className="inline-flex items-center rounded-full border border-menu-lime/40 bg-menu-lime/10 px-2 py-0.5 text-[10px] font-semibold text-menu-lime">
                            Updated
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-medium text-menu-text truncate">
                        {order.items
                          .map((item) => `${item.quantity}× ${item.name}`)
                          .join(', ') || 'Order'}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-menu-muted">
                        <span className="inline-flex items-center gap-1">
                          {order.type === OrderType.DELIVERY ? (
                            <MapPin className="h-3 w-3 text-menu-lime" aria-hidden="true" />
                          ) : (
                            <Store className="h-3 w-3 text-menu-lime" aria-hidden="true" />
                          )}
                          {order.type === OrderType.DELIVERY ? 'Delivery' : 'Takeaway'}
                        </span>
                        <span className="tabular-nums">
                          {itemCount} {itemCount === 1 ? 'item' : 'items'}
                        </span>
                        {createdDate && (
                          <span className="font-mono text-[11px] text-menu-subtle">
                            {formatIstTimestamp(createdDate)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        {hasOrderBeenModified(order) &&
                          typeof order.originalTotal === 'number' &&
                          order.originalTotal !== order.total && (
                            <span className="block font-mono text-[11px] line-through text-menu-subtle tabular-nums">
                              {formatInr(order.originalTotal)}
                            </span>
                          )}
                        <span className="font-mono text-sm font-semibold text-menu-lime tabular-nums">
                          {formatInr(order.total)}
                        </span>
                      </div>
                      <ChevronRight
                        className="h-4 w-4 text-menu-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-menu-lime"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => void handleLoadMore()}
            disabled={loadingMore}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-menu-border bg-menu-card px-6 text-xs font-semibold text-menu-text hover:border-menu-subtle disabled:opacity-60 cursor-pointer"
          >
            {loadingMore ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Loading more...
              </>
            ) : (
              'Load more orders'
            )}
          </button>
        </div>
      )}
    </div>
  );
}
