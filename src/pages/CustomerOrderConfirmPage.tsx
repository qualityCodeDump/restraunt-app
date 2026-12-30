import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Loader2,
  MapPin,
  Phone,
  Store,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { getCustomerOrderById, getRestaurantBySlug } from '../lib/firestore';
import { formatIstTimestamp } from '../lib/hours';
import { OrderType, type OrderDoc, type RestaurantDoc } from '../lib/models';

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
  const [error, setError] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [order, setOrder] = useState<OrderDoc | null>(null);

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

    async function load() {
      try {
        const foundRestaurant = await getRestaurantBySlug(slug);
        if (!active) return;
        if (!foundRestaurant) {
          setError('Restaurant not found.');
          return;
        }
        setRestaurant(foundRestaurant);

        const foundOrder = await getCustomerOrderById(foundRestaurant.id, orderId);
        if (!active) return;
        if (!foundOrder) {
          setError('Order not found for your account.');
          return;
        }
        if (foundOrder.customerId !== user?.uid) {
          setError('You do not have permission to view this order.');
          return;
        }
        setOrder(foundOrder);
      } catch {
        if (!active) return;
        setError('Could not load this order. Ensure you are signed in with the account that placed it.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [authReady, user, slug, orderId]);

  if (!authReady || loading) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-6 flex items-center gap-2.5 text-sm text-menu-muted">
        <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
        <span>Loading order confirmation...</span>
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

  if (error || !order || !restaurant) {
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
        <Link
          to={`/customer/${slug}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to menu
        </Link>
      </section>
    );
  }

  const shortOrderRef = order.id.replace(/^ord_/, '').slice(0, 8).toUpperCase();
  const createdDate = order.createdAt?.toDate?.() ?? null;
  const expiresDate = order.expiresAt?.toDate?.() ?? null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Status hero — must NOT say "confirmed" */}
      <section className="rounded-3xl border border-menu-lime/40 bg-menu-panel p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-950/70 px-3 py-1 text-xs font-semibold text-amber-300">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Pending
          </span>
          <span className="font-mono text-xs text-menu-subtle">Order #{shortOrderRef}</span>
        </div>

        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-menu-text">
            Waiting for the restaurant to accept.
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-menu-muted">
            Your order has been sent to <strong className="text-menu-text">{restaurant.name}</strong>
            . Please keep this page open — it is not confirmed until the restaurant accepts it.
          </p>
        </div>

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
              {order.type === OrderType.DELIVERY ? 'Cash on Delivery' : 'Pay at pickup'} · Due
            </dd>
          </div>
        </dl>

        {restaurant.phone && (
          <a
            href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-menu-border bg-menu-card px-4 py-2 text-xs font-semibold text-menu-text hover:border-menu-subtle"
          >
            <Phone className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
            Call {restaurant.name} ({restaurant.phone})
          </a>
        )}
      </section>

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

        <p className="text-[11px] text-menu-subtle">
          Live 30-second status polling, cancellation while Pending, and order history arrive in
          Milestone M5.
        </p>
      </section>

      <Link
        to={`/customer/${restaurant.slug}`}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to {restaurant.name} menu
      </Link>
    </div>
  );
}
