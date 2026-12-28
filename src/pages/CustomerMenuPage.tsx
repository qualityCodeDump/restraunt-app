import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  Phone,
  UtensilsCrossed,
} from 'lucide-react';
import { getPublicMenu, getRestaurantBySlug } from '../lib/firestore';
import {
  DISPLAY_WEEKDAYS,
  evaluateRestaurantAvailability,
  formatShortHours,
} from '../lib/hours';
import {
  RestaurantStatus,
  type CategoryDoc,
  type MenuItemDoc,
  type RestaurantDoc,
} from '../lib/models';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatPrice(amount: number): string {
  return inrFormatter.format(amount);
}

function MenuItemImage({ imageUrl, name }: { imageUrl?: string; name: string }) {
  const [failed, setFailed] = useState(false);

  if (!imageUrl || failed) {
    return (
      <div
        aria-hidden="true"
        className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-100 text-slate-400"
      >
        <UtensilsCrossed className="h-6 w-6" />
      </div>
    );
  }

  return (
    <img
      src={imageUrl}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-24 w-24 shrink-0 rounded-md border border-slate-200 object-cover"
    />
  );
}

function MenuItemCard({ item }: { item: MenuItemDoc }) {
  return (
    <article
      className={`flex gap-4 py-5 ${item.soldOut ? 'opacity-65' : ''}`}
      aria-label={item.soldOut ? `${item.name} (Sold out)` : item.name}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="font-display text-base font-semibold text-slate-900">{item.name}</h3>
          {item.soldOut && (
            <span className="text-xs font-semibold text-amber-800">Sold out</span>
          )}
        </div>

        <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
          {formatPrice(item.price)}
          {item.calories != null && item.calories > 0 && (
            <span className="ml-2 font-sans text-xs font-normal text-slate-500">
              · {item.calories} kcal
            </span>
          )}
        </p>

        {item.description && (
          <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.description}</p>
        )}

        {item.ingredients && (
          <p className="mt-1.5 text-xs text-slate-500">
            <span className="font-medium text-slate-600">Ingredients:</span> {item.ingredients}
          </p>
        )}

        {(item.sizes.length > 0 || item.addons.length > 0) && (
          <div className="mt-2.5 space-y-1 text-xs text-slate-500">
            {item.sizes.length > 0 && (
              <p>
                <span className="font-medium text-slate-600">Sizes:</span>{' '}
                {item.sizes.map((s) => `${s.label} (${formatPrice(s.price)})`).join(' · ')}
              </p>
            )}
            {item.addons.length > 0 && (
              <p>
                <span className="font-medium text-slate-600">Add-ons:</span>{' '}
                {item.addons.map((a) => `${a.label} (+${formatPrice(a.price)})`).join(' · ')}
              </p>
            )}
          </div>
        )}

        <p className="mt-3 text-xs text-slate-500">
          {item.soldOut
            ? 'Currently unavailable and cannot be added.'
            : 'Cart & ordering unlock in Milestones M3–M4.'}
        </p>
      </div>

      <MenuItemImage imageUrl={item.imageUrl} name={item.name} />
    </article>
  );
}

export function CustomerMenuPage() {
  const { slug = '' } = useParams<{ slug: string }>();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [items, setItems] = useState<MenuItemDoc[]>([]);
  const [hoursOpen, setHoursOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setRestaurant(null);
    setCategories([]);
    setItems([]);

    async function load() {
      try {
        const found = await getRestaurantBySlug(slug);
        if (!active) return;

        if (!found) {
          setRestaurant(null);
          setLoading(false);
          return;
        }

        setRestaurant(found);

        if (found.status === RestaurantStatus.ACTIVE) {
          const payload = await getPublicMenu(found);
          if (!active) return;
          setCategories(payload.categories);
          setItems(payload.items);
        }
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Unable to load menu right now.';
        setError(message);
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [slug]);

  const availability = useMemo(
    () => (restaurant ? evaluateRestaurantAvailability(restaurant) : null),
    [restaurant]
  );

  const groupedCategories = useMemo(() => {
    return categories
      .map((category) => ({
        category,
        items: items.filter((item) => item.categoryId === category.id),
      }))
      .filter((group) => group.items.length > 0);
  }, [categories, items]);

  if (loading) {
    return (
      <div className="space-y-8" aria-busy="true" aria-label="Loading restaurant menu">
        <div className="space-y-3 border border-slate-200 bg-white p-8">
          <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
          <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
          <div className="h-4 w-80 max-w-full animate-pulse rounded bg-slate-100" />
        </div>
        <div className="space-y-4 border border-slate-200 bg-white p-8">
          <div className="h-5 w-40 animate-pulse rounded bg-slate-200" />
          <div className="h-20 w-full animate-pulse rounded bg-slate-100" />
          <div className="h-20 w-full animate-pulse rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  if (error) {
    const looksLikeIndexError = error.toLowerCase().includes('index');
    return (
      <section className="max-w-2xl border border-slate-200 bg-white p-8">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900">
              Could not load this menu
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {looksLikeIndexError
                ? 'The Firestore composite index on restaurants (slug ASC, status ASC) is missing or still building. Deploy firestore.indexes.json or create it in Firebase Console.'
                : 'A Firestore read error occurred while loading this restaurant link.'}
            </p>
            <pre className="mt-4 overflow-x-auto border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
              {error}
            </pre>
            <Link
              to="/"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to overview
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (!restaurant) {
    return (
      <section className="max-w-2xl border border-slate-200 bg-white p-8">
        <p className="font-mono text-xs text-slate-500">Slug: {slug}</p>
        <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-slate-900">
          Restaurant not found
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          We could not find an active ordering page for this link. Double-check the URL or return to
          the overview to enter a different slug.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </section>
    );
  }

  if (restaurant.status === RestaurantStatus.DEACTIVATED) {
    return (
      <section className="max-w-2xl border border-slate-200 bg-white p-8">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
          {restaurant.name || 'Restaurant'}
        </h1>
        <p className="mt-3 text-sm font-medium text-slate-900">Not taking orders</p>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          This restaurant is currently not accepting online orders. Please check back later.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </section>
    );
  }

  const accentStyle =
    restaurant.branding?.accentColor && /^#[0-9a-fA-F]{6}$/.test(restaurant.branding.accentColor)
      ? restaurant.branding.accentColor
      : undefined;

  const serviceSummary = [
    restaurant.supportsDelivery ? `Delivery (${formatPrice(restaurant.deliveryFee)} · ${restaurant.deliveryRadiusKm} km)` : null,
    restaurant.supportsTakeaway ? 'Takeaway' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-8">
      <div className="border border-slate-200 bg-white">
        {restaurant.branding?.bannerUrl && (
          <div className="h-40 w-full overflow-hidden border-b border-slate-200 bg-slate-100">
            <img
              src={restaurant.branding.bannerUrl}
              alt={`${restaurant.name} banner`}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
        )}

        <div className="p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="font-mono text-xs text-slate-500">
                /customer/{restaurant.slug}
                {availability && (
                  <>
                    {' · '}
                    <span
                      className={`font-sans font-semibold ${
                        availability.canOrder ? 'text-teal-700' : 'text-amber-800'
                      }`}
                    >
                      {availability.headline}
                    </span>
                  </>
                )}
              </p>
              <h1
                className="mt-2 font-display text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl"
                style={accentStyle ? { color: accentStyle } : undefined}
              >
                {restaurant.name}
              </h1>
              {restaurant.branding?.tagline && (
                <p className="mt-1.5 text-sm text-slate-600">{restaurant.branding.tagline}</p>
              )}
            </div>

            {restaurant.phone && (
              <a
                href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                {restaurant.phone}
              </a>
            )}
          </div>

          <dl className="mt-6 grid grid-cols-1 gap-x-8 gap-y-3 border-t border-slate-200 pt-5 text-xs text-slate-600 sm:grid-cols-3">
            <div>
              <dt className="font-medium text-slate-500">Today&apos;s hours</dt>
              <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                {availability?.todayHoursLabel ?? 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">FSSAI licence</dt>
              <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                {restaurant.fssaiNumber || 'Not listed'}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Service options</dt>
              <dd className="mt-0.5 text-slate-900">{serviceSummary || 'Contact restaurant'}</dd>
            </div>
          </dl>

          {availability && (
            <div
              className={`mt-5 flex items-start gap-2.5 border px-4 py-3 text-xs ${
                availability.canOrder
                  ? 'border-slate-200 bg-slate-50 text-slate-700'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">{availability.detail}</p>
            </div>
          )}

          <div className="mt-4">
            <button
              type="button"
              onClick={() => setHoursOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 transition-colors hover:text-slate-900 cursor-pointer"
              aria-expanded={hoursOpen}
            >
              {hoursOpen ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Weekly opening hours (IST)
            </button>

            {hoursOpen && (
              <dl className="mt-3 grid max-w-md grid-cols-2 gap-x-4 gap-y-1.5 border border-slate-200 bg-slate-50 p-4 text-xs">
                {DISPLAY_WEEKDAYS.map(({ key, label }) => (
                  <div key={key} className="contents">
                    <dt className="font-medium text-slate-700">{label}</dt>
                    <dd className="text-right font-mono text-slate-900 tabular-nums">
                      {formatShortHours(restaurant.openingHours?.[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      </div>

      {groupedCategories.length === 0 ? (
        <section className="border border-slate-200 bg-white p-8 text-center">
          <h2 className="font-display text-lg font-semibold text-slate-900">Menu is empty</h2>
          <p className="mt-2 text-sm text-slate-600">
            No visible categories or menu items are published for this restaurant yet.
          </p>
        </section>
      ) : (
        <div className="space-y-8">
          {groupedCategories.map(({ category, items: categoryItems }) => (
            <section
              key={category.id}
              aria-labelledby={`cat-${category.id}`}
              className="border border-slate-200 bg-white px-6 py-6 sm:px-8"
            >
              <div className="border-b border-slate-200 pb-3">
                <h2
                  id={`cat-${category.id}`}
                  className="font-display text-xl font-semibold tracking-tight text-slate-900"
                >
                  {category.name}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {categoryItems.length} {categoryItems.length === 1 ? 'item' : 'items'}
                </p>
              </div>
              <div className="divide-y divide-slate-200">
                {categoryItems.map((item) => (
                  <MenuItemCard key={item.id} item={item} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <div className="pt-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </div>
    </div>
  );
}
