import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Phone,
  Plus,
  ReceiptText,
  ShoppingBag,
  UtensilsCrossed,
} from 'lucide-react';
import { CartDrawer } from '../components/CartDrawer';
import { ItemOptionsModal } from '../components/ItemOptionsModal';
import { useAuth } from '../hooks/useAuth';
import {
  addOrMergeCartItem,
  applyRevalidatedPrices,
  clearCart,
  computeCartItemCount,
  computeCartSubtotal,
  createEmptyCart,
  loadCart,
  removeCartItem,
  revalidateCart,
  saveCart,
  updateCartItemOptions,
  updateCartItemQuantity,
  type CartContainer,
  type CartLineItem,
  type CartRevalidationResult,
} from '../lib/cart';
import {
  getLatestCustomerOrder,
  getPublicMenu,
  getRestaurantById,
  getRestaurantBySlug,
  getVisibleCategories,
  getVisibleMenuItems,
} from '../lib/firestore';
import { filterPublicMenuItems } from '../lib/menuManagement';
import {
  DISPLAY_WEEKDAYS,
  evaluateRestaurantAvailability,
  formatShortHours,
} from '../lib/hours';
import {
  RestaurantStatus,
  type CategoryDoc,
  type MenuItemAddon,
  type MenuItemDoc,
  type OrderDoc,
  type RestaurantDoc,
} from '../lib/models';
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

function ProductImage({
  imageUrl,
  name,
  className,
}: {
  imageUrl?: string;
  name: string;
  className: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!imageUrl || failed) {
    return (
      <div
        aria-hidden="true"
        className={`flex items-center justify-center bg-menu-panel text-menu-subtle ${className}`}
      >
        <UtensilsCrossed className="h-7 w-7 opacity-70" />
      </div>
    );
  }

  return (
    <img
      src={imageUrl}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}

interface MenuCardProps {
  item: MenuItemDoc;
  qtyInCart: number;
  onOpenOptions: (item: MenuItemDoc) => void;
  onQuickAdd: (item: MenuItemDoc) => void;
}

function ProductGridCard({ item, qtyInCart, onOpenOptions, onQuickAdd }: MenuCardProps) {
  const hasRequiredOptions = item.sizes.length > 0 || item.addons.length > 0;

  return (
    <article
      className={`group flex flex-col justify-between rounded-2xl border border-menu-border bg-menu-card p-3 transition-transform duration-100 sm:p-3.5 ${
        item.soldOut ? 'opacity-60' : 'hover:border-menu-subtle'
      }`}
      aria-label={item.soldOut ? `${item.name} (Sold out)` : item.name}
    >
      <div>
        <button
          type="button"
          onClick={() => {
            if (!item.soldOut) onOpenOptions(item);
          }}
          disabled={item.soldOut}
          className="relative block w-full overflow-hidden rounded-2xl border border-menu-border/60 text-left disabled:cursor-not-allowed cursor-pointer active:scale-[0.98] transition-transform duration-100"
        >
          <ProductImage
            imageUrl={item.imageUrl}
            name={item.name}
            className="aspect-4/3 w-full"
          />
          {item.soldOut && (
            <span className="absolute top-2 left-2 rounded-full bg-menu-canvas/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
              Sold out
            </span>
          )}
          {!item.soldOut && qtyInCart > 0 && (
            <span className="absolute top-2 right-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-menu-lime px-1.5 font-mono text-[11px] font-bold text-menu-canvas tabular-nums">
              {qtyInCart}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            if (!item.soldOut) onOpenOptions(item);
          }}
          disabled={item.soldOut}
          className="mt-3 block w-full text-left disabled:cursor-not-allowed cursor-pointer"
        >
          <h3 className="font-display text-sm font-semibold leading-snug text-menu-text line-clamp-2 sm:text-[15px]">
            {item.name}
          </h3>
          {item.calories != null && item.calories > 0 && (
            <p className="mt-0.5 text-[11px] text-menu-subtle tabular-nums">
              {item.calories} kcal
            </p>
          )}
          {item.description && (
            <p className="mt-1 hidden text-xs leading-relaxed text-menu-subtle line-clamp-2 sm:block">
              {item.description}
            </p>
          )}
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 pt-1">
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold text-menu-text tabular-nums sm:text-[15px]">
            {formatInr(item.price)}
          </p>
          {item.sizes.length > 0 && !item.soldOut && (
            <p className="text-[10px] text-menu-subtle">Options available</p>
          )}
        </div>

        <button
          type="button"
          disabled={item.soldOut}
          onClick={() => {
            if (item.soldOut) return;
            if (hasRequiredOptions) {
              onOpenOptions(item);
            } else {
              onQuickAdd(item);
            }
          }}
          aria-label={
            item.soldOut
              ? `${item.name} is sold out`
              : hasRequiredOptions
                ? `Choose options for ${item.name}`
                : `Add ${item.name} to cart`
          }
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-100 active:scale-90 ${
            item.soldOut
              ? 'cursor-not-allowed border border-menu-border bg-menu-panel text-menu-subtle'
              : 'cursor-pointer bg-menu-lime text-menu-canvas hover:bg-menu-lime-hover'
          }`}
        >
          {hasRequiredOptions && !item.soldOut ? (
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
          )}
        </button>
      </div>
    </article>
  );
}

export function CustomerMenuPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { user, authReady } = useAuth();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [items, setItems] = useState<MenuItemDoc[]>([]);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [latestOrder, setLatestOrder] = useState<OrderDoc | null>(null);

  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [cart, setCart] = useState<CartContainer>(() => createEmptyCart('', slug));
  const [cartOpen, setCartOpen] = useState(false);

  const [modalItem, setModalItem] = useState<MenuItemDoc | null>(null);
  const [editingLine, setEditingLine] = useState<CartLineItem | null>(null);
  const [quickFeedback, setQuickFeedback] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const [revalidating, setRevalidating] = useState(false);
  const [revalidationError, setRevalidationError] = useState<string | null>(null);
  const [revalidation, setRevalidation] = useState<CartRevalidationResult | null>(null);
  const [checkoutReadyNotice, setCheckoutReadyNotice] = useState<string | null>(null);
  const revalidationReqIdRef = useRef(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setRestaurant(null);
    setCategories([]);
    setItems([]);
    setCart(createEmptyCart('', slug));
    setCartOpen(false);
    revalidationReqIdRef.current += 1;
    setRevalidating(false);
    setRevalidation(null);
    setRevalidationError(null);
    setCheckoutReadyNotice(null);
    setModalItem(null);
    setEditingLine(null);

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
        const restored = loadCart(found.id, found.slug);
        setCart(restored);

        if (found.status === RestaurantStatus.ACTIVE) {
          const payload = await getPublicMenu(found);
          if (!active) return;
          setCategories(payload.categories);
          setItems(payload.items);
          setActiveCategoryId(payload.categories[0]?.id ?? null);
        }
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Unable to load menu right now.';
        setError(message);
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [slug]);

  // Bounded limit(1) latest-order status strip query — ONLY when signed in
  useEffect(() => {
    let active = true;
    if (!authReady || !user || !restaurant || restaurant.status !== RestaurantStatus.ACTIVE) {
      setLatestOrder(null);
      return;
    }

    async function loadLatest() {
      try {
        const latest = await getLatestCustomerOrder(restaurant!.id, user!.uid);
        if (!active) return;
        if (latest && latest.customerId === user!.uid) {
          setLatestOrder(latest);
        } else {
          setLatestOrder(null);
        }
      } catch {
        // Silently omit strip if composite index isn't built yet or read fails
        if (active) setLatestOrder(null);
      }
    }

    void loadLatest();
    return () => {
      active = false;
    };
  }, [authReady, restaurant, user]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const flashQuickFeedback = useCallback((message: string) => {
    setQuickFeedback(message);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setQuickFeedback(null);
    }, 1600);
  }, []);

  const commitCart = useCallback(
    (updater: (prev: CartContainer) => CartContainer) => {
      setCheckoutReadyNotice(null);
      setCart((prev) => {
        const next = updater(prev);
        if (next.restaurantId) {
          saveCart(next);
        }
        return next;
      });
    },
    []
  );

  const runLiveRevalidation = useCallback(
    async (targetCart: CartContainer): Promise<CartRevalidationResult | null> => {
      if (!targetCart.restaurantId) return null;
      const reqId = ++revalidationReqIdRef.current;
      setRevalidating(true);
      setRevalidationError(null);
      try {
        const [freshRestaurant, freshCategories, rawFreshItems] = await Promise.all([
          getRestaurantById(targetCart.restaurantId, { fromServer: true }),
          getVisibleCategories(targetCart.restaurantId, { fromServer: true }),
          getVisibleMenuItems(targetCart.restaurantId, { fromServer: true }),
        ]);
        if (reqId !== revalidationReqIdRef.current) return null;
        if (freshRestaurant) {
          setRestaurant(freshRestaurant);
        }
        const freshItems = filterPublicMenuItems(rawFreshItems, freshCategories);
        setCategories(freshCategories);
        setItems(freshItems);
        const result = revalidateCart(targetCart, freshRestaurant, freshItems);
        setRevalidation(result);
        return result;
      } catch (err) {
        if (reqId !== revalidationReqIdRef.current) return null;
        const message = err instanceof Error ? err.message : 'Revalidation failed.';
        setRevalidationError(message);
        return null;
      } finally {
        if (reqId === revalidationReqIdRef.current) {
          setRevalidating(false);
        }
      }
    },
    []
  );

  const handleOpenCart = useCallback(() => {
    setCheckoutReadyNotice(null);
    setCartOpen(true); // Open immediately (<100ms) with non-blocking verifying banner
    if (cart.restaurantId) {
      void runLiveRevalidation(cart);
    }
  }, [cart, runLiveRevalidation]);

  const handleQuickAdd = useCallback(
    (item: MenuItemDoc) => {
      if (!restaurant || item.soldOut) return;
      commitCart((prev) => {
        const baseCart = prev.restaurantId ? prev : createEmptyCart(restaurant.id, restaurant.slug);
        return addOrMergeCartItem(baseCart, {
          item,
          sizeLabel: null,
          addons: [],
          quantity: 1,
          note: '',
        });
      });
      setRevalidation(null);
      flashQuickFeedback(`Added ${item.name}`);
    },
    [commitCart, flashQuickFeedback, restaurant]
  );

  const handleModalSubmit = useCallback(
    (payload: {
      item: MenuItemDoc;
      sizeLabel: string | null;
      addons: MenuItemAddon[];
      quantity: number;
      note: string;
      editingLineId?: string;
    }) => {
      if (!restaurant) return;
      const baseCart = cart.restaurantId ? cart : createEmptyCart(restaurant.id, restaurant.slug);
      const next = payload.editingLineId
        ? updateCartItemOptions(baseCart, payload.editingLineId, {
            item: payload.item,
            sizeLabel: payload.sizeLabel,
            addons: payload.addons,
            quantity: payload.quantity,
            note: payload.note,
          })
        : addOrMergeCartItem(baseCart, {
            item: payload.item,
            sizeLabel: payload.sizeLabel,
            addons: payload.addons,
            quantity: payload.quantity,
            note: payload.note,
          });
      setCheckoutReadyNotice(null);
      if (next.restaurantId) {
        saveCart(next);
      }
      setCart(next);
      setModalItem(null);
      setEditingLine(null);
      if (cartOpen) {
        setRevalidation(
          next.items.length === 0 ? null : revalidateCart(next, restaurant, items)
        );
      } else {
        setRevalidation(null);
      }
      flashQuickFeedback(
        payload.editingLineId ? `Updated ${payload.item.name}` : `Added ${payload.item.name}`
      );
    },
    [cart, cartOpen, flashQuickFeedback, items, restaurant]
  );

  const handleChangeQuantity = useCallback(
    (lineId: string, nextQuantity: number) => {
      const next = updateCartItemQuantity(cart, lineId, nextQuantity);
      setCheckoutReadyNotice(null);
      if (next.restaurantId) {
        saveCart(next);
      }
      setCart(next);
      if (revalidation) {
        setRevalidation(
          next.items.length === 0 ? null : revalidateCart(next, restaurant, items)
        );
      }
    },
    [cart, items, restaurant, revalidation]
  );

  const handleRemoveLine = useCallback(
    (lineId: string) => {
      const next = removeCartItem(cart, lineId);
      setCheckoutReadyNotice(null);
      if (next.restaurantId) {
        saveCart(next);
      }
      setCart(next);
      if (revalidation) {
        setRevalidation(
          next.items.length === 0 ? null : revalidateCart(next, restaurant, items)
        );
      }
    },
    [cart, items, restaurant, revalidation]
  );

  const handleClearCart = useCallback(() => {
    commitCart((prev) => clearCart(prev));
    setRevalidation(null);
  }, [commitCart]);

  const handleAcceptPrices = useCallback(() => {
    if (!revalidation) return;
    const next = applyRevalidatedPrices(cart, revalidation);
    setCheckoutReadyNotice(null);
    if (next.restaurantId) {
      saveCart(next);
    }
    setCart(next);
    setRevalidation(revalidateCart(next, restaurant, items));
    flashQuickFeedback('Updated prices accepted');
  }, [cart, flashQuickFeedback, items, restaurant, revalidation]);

  const handleEditLine = useCallback(
    (line: CartLineItem) => {
      const liveItem = items.find((i) => i.id === line.itemId);
      if (!liveItem || liveItem.soldOut) return;
      setEditingLine(line);
      setModalItem(liveItem);
    },
    [items]
  );

  const handleProceedToCheckout = useCallback(async () => {
    if (cart.items.length === 0) return;
    setCheckoutReadyNotice(null);
    const result = await runLiveRevalidation(cart);
    if (!result) return;
    if (result.orderingBlocked || result.hasHardBlocker || result.hasPriceChange) {
      return;
    }
    const targetSlug = restaurant?.slug || slug;
    setCartOpen(false);
    navigate(`/customer/${targetSlug}/checkout`);
  }, [cart, navigate, restaurant, runLiveRevalidation, slug]);

  const handleJumpCategory = useCallback((categoryId: string) => {
    setActiveCategoryId(categoryId);
    const element = document.getElementById(`cat-${categoryId}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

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

  const featuredItem = useMemo(
    () => items.find((item) => item.visible && !item.soldOut) ?? null,
    [items]
  );

  const qtyByItemId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart.items) {
      map.set(line.itemId, (map.get(line.itemId) ?? 0) + line.quantity);
    }
    return map;
  }, [cart.items]);

  const cartItemCount = useMemo(() => computeCartItemCount(cart.items), [cart.items]);
  const cartSubtotal = useMemo(() => computeCartSubtotal(cart.items), [cart.items]);

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading restaurant menu">
        <div className="space-y-3 rounded-3xl border border-menu-border bg-menu-panel p-6">
          <div className="h-4 w-28 animate-pulse rounded-full bg-menu-card" />
          <div className="h-8 w-60 animate-pulse rounded-full bg-menu-card" />
          <div className="h-4 w-72 max-w-full animate-pulse rounded-full bg-menu-card/70" />
        </div>
        <div className="flex gap-2 overflow-hidden">
          <div className="h-10 w-24 animate-pulse rounded-full bg-menu-card" />
          <div className="h-10 w-24 animate-pulse rounded-full bg-menu-card" />
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="space-y-3 rounded-2xl border border-menu-border bg-menu-card p-3"
            >
              <div className="aspect-4/3 w-full animate-pulse rounded-2xl bg-menu-panel" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-menu-panel" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-menu-panel" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    const looksLikeIndexError = error.toLowerCase().includes('index');
    return (
      <section className="max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <h1 className="font-display text-xl font-semibold text-menu-text">
              Could not load this menu
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-menu-muted">
              {looksLikeIndexError
                ? 'The Firestore composite index on restaurants (slug ASC, status ASC) is missing or still building.'
                : 'A Firestore read error occurred while loading this restaurant link.'}
            </p>
            <pre className="mt-4 overflow-x-auto rounded-2xl border border-menu-border bg-menu-card p-3 font-mono text-xs text-menu-muted">
              {error}
            </pre>
            <Link
              to="/"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover whitespace-nowrap shrink-0"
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
      <section className="max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8">
        <p className="font-mono text-xs text-menu-subtle">Slug: {slug}</p>
        <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-menu-text">
          Restaurant not found
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-menu-muted">
          We could not find an active ordering page for this link. Double-check the URL or return to
          the overview to enter a different slug.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </section>
    );
  }

  if (restaurant.status === RestaurantStatus.DEACTIVATED) {
    return (
      <section className="max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-menu-text">
          {restaurant.name || 'Restaurant'}
        </h1>
        <p className="mt-3 text-sm font-semibold text-amber-300">Not taking orders</p>
        <p className="mt-2 text-sm leading-relaxed text-menu-muted">
          This restaurant is currently not accepting online orders. Please check back later.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </section>
    );
  }

  const serviceSummary = [
    restaurant.supportsDelivery
      ? `Delivery (${formatInr(restaurant.deliveryFee)} · ${restaurant.deliveryRadiusKm} km)`
      : null,
    restaurant.supportsTakeaway ? 'Takeaway' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const latestOrderEffectiveStatus = latestOrder
    ? computeEffectiveOrderStatus(latestOrder, Date.now())
    : null;

  return (
    <div className="space-y-6">
      {/* Returning signed-in customer latest-order strip (bounded limit(1), links to M4 route) */}
      {user && latestOrder && latestOrderEffectiveStatus && (
        <Link
          to={`/customer/${restaurant.slug}/orders/${latestOrder.id}`}
          className="group flex items-center justify-between gap-3 rounded-2xl border border-menu-lime/35 bg-menu-panel px-4 py-3 transition-colors hover:border-menu-lime/70"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getOrderStatusBadgeClasses(
                latestOrderEffectiveStatus
              )}`}
            >
              {getOrderStatusLabel(latestOrderEffectiveStatus)}
            </span>
            <span className="font-mono text-menu-subtle">
              #{formatShortOrderRef(latestOrder.id)}
            </span>
            <span className="truncate font-medium text-menu-text">
              Latest order · {formatInr(latestOrder.total)}
            </span>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-menu-lime">
            View
            <ChevronRight
              className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
        </Link>
      )}

      {/* Compact menu hero header (pure UI, no schema change, does not delay load) */}
      <section className="overflow-hidden rounded-3xl border border-menu-border bg-menu-panel">
        {restaurant.branding?.bannerUrl && (
          <div className="h-32 w-full overflow-hidden border-b border-menu-border bg-menu-card sm:h-40">
            <img
              src={restaurant.branding.bannerUrl}
              alt={`${restaurant.name} banner`}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
        )}

        <div className="p-5 sm:p-7">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="font-mono text-menu-subtle">/customer/{restaurant.slug}</span>
                {availability && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-semibold ${
                      availability.canOrder
                        ? 'bg-menu-lime/15 text-menu-lime'
                        : 'bg-amber-950/70 text-amber-300'
                    }`}
                  >
                    {availability.headline}
                  </span>
                )}
              </div>

              <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-menu-text sm:text-3xl">
                {restaurant.name}
              </h1>
              {restaurant.branding?.tagline && (
                <p className="mt-1.5 text-sm leading-relaxed text-menu-muted">
                  {restaurant.branding.tagline}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                {restaurant.phone && (
                  <a
                    href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3.5 py-1.5 text-xs font-medium text-menu-text transition-all duration-100 hover:border-menu-subtle active:scale-[0.97] whitespace-nowrap shrink-0"
                  >
                    <Phone className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
                    {restaurant.phone}
                  </a>
                )}
                {restaurant.fssaiNumber && (
                  <span className="inline-flex min-h-9 items-center rounded-full border border-menu-border bg-menu-card/60 px-3.5 py-1.5 font-mono text-[11px] text-menu-muted tabular-nums">
                    FSSAI {restaurant.fssaiNumber}
                  </span>
                )}
                <Link
                  to={`/customer/${restaurant.slug}/orders`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3.5 py-1.5 text-xs font-medium text-menu-text transition-all duration-100 hover:border-menu-lime/60 active:scale-[0.97] whitespace-nowrap shrink-0"
                >
                  <ReceiptText className="h-3.5 w-3.5 text-menu-lime" aria-hidden="true" />
                  My orders
                </Link>
              </div>
            </div>

            {/* One featured visible available item (optional hero card) */}
            {featuredItem && (
              <div className="flex w-full items-center gap-3 rounded-2xl border border-menu-border bg-menu-card p-3 md:w-72 shrink-0">
                <ProductImage
                  imageUrl={featuredItem.imageUrl}
                  name={featuredItem.name}
                  className="h-16 w-16 shrink-0 rounded-xl border border-menu-border/60"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-menu-lime">
                    Featured dish
                  </p>
                  <p className="mt-0.5 font-display text-sm font-semibold text-menu-text truncate">
                    {featuredItem.name}
                  </p>
                  <p className="font-mono text-xs text-menu-muted tabular-nums">
                    {formatInr(featuredItem.price)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (featuredItem.sizes.length > 0 || featuredItem.addons.length > 0) {
                      setEditingLine(null);
                      setModalItem(featuredItem);
                    } else {
                      handleQuickAdd(featuredItem);
                    }
                  }}
                  aria-label={`Quick add ${featuredItem.name}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-menu-lime text-menu-canvas transition-all duration-100 hover:bg-menu-lime-hover active:scale-90 cursor-pointer"
                >
                  <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-menu-border pt-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-menu-subtle">Today&apos;s hours (IST)</dt>
              <dd className="mt-0.5 font-mono text-menu-text tabular-nums">
                {availability?.todayHoursLabel ?? 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt className="text-menu-subtle">Service options</dt>
              <dd className="mt-0.5 text-menu-text">{serviceSummary || 'Contact restaurant'}</dd>
            </div>
          </dl>

          {availability && (
            <div
              className={`mt-4 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs ${
                availability.canOrder
                  ? 'border-menu-border bg-menu-card/60 text-menu-muted'
                  : 'border-amber-400/35 bg-amber-950/45 text-amber-100'
              }`}
            >
              <Clock
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  availability.canOrder ? 'text-menu-lime' : 'text-amber-300'
                }`}
                aria-hidden="true"
              />
              <p className="leading-relaxed">{availability.detail}</p>
            </div>
          )}

          <div className="mt-3">
            <button
              type="button"
              onClick={() => setHoursOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-menu-muted transition-colors hover:text-menu-text cursor-pointer"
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
              <dl className="mt-3 grid max-w-md grid-cols-2 gap-x-4 gap-y-1.5 rounded-2xl border border-menu-border bg-menu-card p-4 text-xs">
                {DISPLAY_WEEKDAYS.map(({ key, label }) => (
                  <div key={key} className="contents">
                    <dt className="font-medium text-menu-muted">{label}</dt>
                    <dd className="text-right font-mono text-menu-text tabular-nums">
                      {formatShortHours(restaurant.openingHours?.[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      </section>

      {/* Horizontal scrollable category jump pills (no search, no filters) */}
      {groupedCategories.length > 0 && (
        <nav
          aria-label="Menu categories"
          className="no-scrollbar sticky top-0 z-20 -mx-4 flex items-center gap-2 overflow-x-auto bg-menu-canvas/95 px-4 py-3 backdrop-blur-xs sm:-mx-0 sm:px-0"
        >
          {groupedCategories.map(({ category }) => {
            const active = activeCategoryId === category.id;
            return (
              <button
                key={category.id}
                type="button"
                onClick={() => handleJumpCategory(category.id)}
                className={`min-h-9 shrink-0 rounded-full border px-4 py-1.5 text-xs font-semibold transition-all duration-100 active:scale-[0.96] whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                    : 'border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                }`}
              >
                {category.name}
              </button>
            );
          })}
        </nav>
      )}

      {/* Menu grid sections (2 columns on mobile) */}
      {groupedCategories.length === 0 ? (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-8 text-center">
          <h2 className="font-display text-lg font-semibold text-menu-text">Menu is empty</h2>
          <p className="mt-2 text-sm text-menu-muted">
            No visible categories or menu items are published for this restaurant yet.
          </p>
        </section>
      ) : (
        <div className="space-y-8">
          {groupedCategories.map(({ category, items: categoryItems }) => (
            <section
              key={category.id}
              id={`cat-${category.id}`}
              aria-labelledby={`heading-cat-${category.id}`}
              className="scroll-mt-20 space-y-3"
            >
              <div className="flex items-baseline justify-between gap-2 px-0.5">
                <h2
                  id={`heading-cat-${category.id}`}
                  className="font-display text-lg font-semibold tracking-tight text-menu-text sm:text-xl"
                >
                  {category.name}
                </h2>
                <span className="text-xs text-menu-subtle tabular-nums">
                  {categoryItems.length} {categoryItems.length === 1 ? 'item' : 'items'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                {categoryItems.map((item) => (
                  <ProductGridCard
                    key={item.id}
                    item={item}
                    qtyInCart={qtyByItemId.get(item.id) ?? 0}
                    onOpenOptions={(chosen) => {
                      setEditingLine(null);
                      setModalItem(chosen);
                    }}
                    onQuickAdd={handleQuickAdd}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <div className="pt-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </div>

      {/* Transient <100ms optimistic add/edit confirmation pill */}
      {quickFeedback && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 rounded-full border border-menu-lime/40 bg-menu-panel px-4 py-2 text-xs font-semibold text-menu-lime shadow-lg whitespace-nowrap"
        >
          {quickFeedback}
        </div>
      )}

      {/* Sticky bottom View Cart bar (NO bottom tab bar) */}
      <div className="fixed inset-x-4 bottom-4 z-30 mx-auto max-w-lg sm:bottom-6">
        <button
          type="button"
          onClick={handleOpenCart}
          className="flex min-h-14 w-full items-center justify-between gap-3 rounded-full border border-menu-border bg-menu-panel/95 px-4 py-2.5 text-menu-text shadow-2xl backdrop-blur-md transition-all duration-100 hover:border-menu-subtle active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold tabular-nums ${
                cartItemCount > 0
                  ? 'bg-menu-lime text-menu-canvas'
                  : 'bg-menu-card text-menu-muted'
              }`}
            >
              {cartItemCount > 0 ? cartItemCount : <ShoppingBag className="h-4 w-4" aria-hidden="true" />}
            </span>
            <div className="text-left min-w-0">
              <p className="text-xs font-medium text-menu-muted leading-tight">
                {cartItemCount === 0
                  ? 'Cart is empty'
                  : `${cartItemCount} ${cartItemCount === 1 ? 'item' : 'items'} in cart`}
              </p>
              <p className="font-mono text-sm font-semibold text-menu-text tabular-nums leading-tight">
                {formatInr(cartSubtotal)}
              </p>
            </div>
          </div>

          <span className="inline-flex min-h-10 items-center rounded-full bg-menu-lime px-5 text-xs font-semibold text-menu-canvas whitespace-nowrap shrink-0">
            View Cart
          </span>
        </button>
      </div>

      {/* Cart Drawer */}
      <CartDrawer
        open={cartOpen}
        restaurantName={restaurant.name}
        cart={cart}
        fallbackAvailability={
          availability ?? {
            canBrowse: false,
            canOrder: false,
            state: 'unavailable',
            headline: 'Unavailable',
            detail: 'Restaurant unavailable.',
            todayHoursLabel: 'Unavailable',
          }
        }
        revalidating={revalidating}
        revalidationError={revalidationError}
        revalidation={revalidation}
        checkoutReadyNotice={checkoutReadyNotice}
        suppressEscape={Boolean(modalItem)}
        onClose={() => setCartOpen(false)}
        onRecheck={() => void runLiveRevalidation(cart)}
        onAcceptPrices={handleAcceptPrices}
        onChangeQuantity={handleChangeQuantity}
        onEditLine={handleEditLine}
        onRemoveLine={handleRemoveLine}
        onClearCart={handleClearCart}
        onProceedToCheckout={() => void handleProceedToCheckout()}
      />

      {/* Item Options Bottom Sheet (rendered after CartDrawer + z-[60] so Edit opens on top) */}
      {modalItem && (
        <ItemOptionsModal
          item={modalItem}
          editingLine={editingLine}
          onClose={() => {
            setModalItem(null);
            setEditingLine(null);
          }}
          onSubmit={handleModalSubmit}
        />
      )}
    </div>
  );
}
