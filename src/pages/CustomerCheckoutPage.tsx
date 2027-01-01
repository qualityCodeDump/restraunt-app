import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  LocateFixed,
  MapPin,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  Store,
  Truck,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  applyRevalidatedPrices,
  clearCart,
  computeCartSubtotal,
  createEmptyCart,
  loadCart,
  revalidateCart,
  saveCart,
  type CartContainer,
  type CartRevalidationResult,
} from '../lib/cart';
import {
  buildPendingOrderPayload,
  clearCheckoutRequestId,
  computeCartFingerprint,
  computeDeliveryFeeForType,
  getOrCreateCheckoutRequestId,
  isInAppBrowser,
  isRecentDuplicateCart,
  isValidCustomerPhone,
  loadRecentOrderFingerprint,
  MAX_ORDER_LINE_ITEMS,
  normalizeCustomerPhone,
  sanitizeDeliveryAddress,
  saveRecentOrderFingerprint,
  submitOrderWithIdempotency,
  upsertSavedAddresses,
  type RecentOrderFingerprintRecord,
} from '../lib/checkout';
import {
  createPendingOrderDoc,
  getCustomerOrderByIdForRetry,
  getOwnUserProfile,
  getRestaurantById,
  getRestaurantBySlug,
  getTenantCustomerProfile,
  getVisibleCategories,
  getVisibleMenuItems,
  upsertOwnUserProfile,
  upsertTenantCustomerProfile,
} from '../lib/firestore';
import { filterPublicMenuItems } from '../lib/menuManagement';
import { checkDeliveryRadius } from '../lib/geo';
import {
  OrderType,
  RestaurantStatus,
  type DeliveryAddress,
  type MenuItemDoc,
  type RestaurantDoc,
} from '../lib/models';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

export function CustomerCheckoutPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { user, authReady, authBusy, authError, claims, signInGoogle, clearAuthError } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState<RestaurantDoc | null>(null);
  const [items, setItems] = useState<MenuItemDoc[]>([]);
  const [cart, setCart] = useState<CartContainer>(() => createEmptyCart('', slug));

  const [revalidating, setRevalidating] = useState(false);
  const [revalidation, setRevalidation] = useState<CartRevalidationResult | null>(null);
  const [revalidationError, setRevalidationError] = useState<string | null>(null);
  const revalidationReqIdRef = useRef(0);

  // Customer identity & fulfillment form
  const [profileLoading, setProfileLoading] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderType, setOrderType] = useState<OrderType>(OrderType.DELIVERY);
  const [savedAddresses, setSavedAddresses] = useState<DeliveryAddress[]>([]);
  const [selectedAddressIdx, setSelectedAddressIdx] = useState<number | 'new'>('new');

  // New address inputs (GPS + manual lat/lng — no external map tiles)
  const [addrLabel, setAddrLabel] = useState('');
  const [addrFlat, setAddrFlat] = useState('');
  const [addrStreet, setAddrStreet] = useState('');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrLat, setAddrLat] = useState('');
  const [addrLng, setAddrLng] = useState('');
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);

  // In-app browser & sign-in UX
  const inAppBrowser = useMemo(() => isInAppBrowser(), []);
  const [copiedLink, setCopiedLink] = useState(false);
  const [signInAttemptedFailed, setSignInAttemptedFailed] = useState(false);

  // Order submission state
  const [requestId, setRequestId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkingExisting, setCheckingExisting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [networkUncertain, setNetworkUncertain] = useState(false);
  const submittingRef = useRef(false);

  // M8: client-side same-cart duplicate warning (5-minute window, localStorage per tenant)
  const [recentOrderRecord, setRecentOrderRecord] =
    useState<RecentOrderFingerprintRecord | null>(null);
  const [dismissedFingerprint, setDismissedFingerprint] = useState<string | null>(null);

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
        if (freshRestaurant) setRestaurant(freshRestaurant);
        const freshItems = filterPublicMenuItems(rawFreshItems, freshCategories);
        setItems(freshItems);
        const result = revalidateCart(targetCart, freshRestaurant, freshItems);
        setRevalidation(result);
        return result;
      } catch (err) {
        if (reqId !== revalidationReqIdRef.current) return null;
        setRevalidationError(
          err instanceof Error ? err.message : 'Could not verify live menu right now.'
        );
        return null;
      } finally {
        if (reqId === revalidationReqIdRef.current) setRevalidating(false);
      }
    },
    []
  );

  // Load restaurant, cart, requestId, and initial server revalidation
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setSubmitError(null);
    setNeedsReauth(false);
    setNetworkUncertain(false);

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
        const restoredCart = loadCart(found.id, found.slug);
        setCart(restoredCart);
        setRequestId(getOrCreateCheckoutRequestId(found.id));
        setRecentOrderRecord(loadRecentOrderFingerprint(found.id));

        // Choose default order type strictly from restaurant capability
        if (found.supportsDelivery) {
          setOrderType(OrderType.DELIVERY);
        } else if (found.supportsTakeaway) {
          setOrderType(OrderType.TAKEAWAY);
        }

        if (found.status === RestaurantStatus.ACTIVE && restoredCart.items.length > 0) {
          await runLiveRevalidation(restoredCart);
        }
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load checkout.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [slug, runLiveRevalidation]);

  // Pre-fill signed-in customer profile (per-tenant first, global fallback)
  useEffect(() => {
    let active = true;
    if (!authReady || !user || !restaurant || claims.isDeactivated) {
      return;
    }

    setNeedsReauth(false);
    setSignInAttemptedFailed(false);
    setProfileLoading(true);

    async function loadProfiles() {
      if (!user || !restaurant) return;
      try {
        const [tenantProfile, globalProfile] = await Promise.all([
          getTenantCustomerProfile(restaurant.id, user.uid),
          getOwnUserProfile(user.uid),
        ]);
        if (!active) return;

        const bestName =
          tenantProfile?.name || globalProfile?.name || user.displayName || '';
        const bestPhone = tenantProfile?.phone || globalProfile?.phone || '';

        setCustomerName((prev) => prev || bestName);
        setCustomerPhone((prev) => prev || bestPhone);

        const addresses = tenantProfile?.savedAddresses ?? [];
        setSavedAddresses(addresses);
        if (addresses.length > 0) {
          setSelectedAddressIdx(0);
        } else {
          setSelectedAddressIdx('new');
        }
      } catch {
        // Non-blocking: customer can still fill name, phone, and address manually.
        if (active) {
          setCustomerName((prev) => prev || user.displayName || '');
        }
      } finally {
        if (active) setProfileLoading(false);
      }
    }

    void loadProfiles();
    return () => {
      active = false;
    };
  }, [authReady, user, restaurant, claims.isDeactivated]);

  const activeAddress: DeliveryAddress | null = useMemo(() => {
    if (orderType !== OrderType.DELIVERY) return null;
    if (selectedAddressIdx !== 'new' && savedAddresses[selectedAddressIdx]) {
      return savedAddresses[selectedAddressIdx];
    }
    const lat = Number(addrLat);
    const lng = Number(addrLng);
    if (!addrFlat.trim() || !addrStreet.trim() || !addrLat.trim() || !addrLng.trim()) {
      return null;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      label: addrLabel.trim() || undefined,
      flatOrHouse: addrFlat.trim(),
      street: addrStreet.trim(),
      landmark: addrLandmark.trim() || undefined,
      lat,
      lng,
    };
  }, [
    orderType,
    selectedAddressIdx,
    savedAddresses,
    addrLabel,
    addrFlat,
    addrStreet,
    addrLandmark,
    addrLat,
    addrLng,
  ]);

  const radiusCheck = useMemo(() => {
    if (!restaurant || orderType !== OrderType.DELIVERY || !activeAddress) return null;
    return checkDeliveryRadius(
      restaurant.location,
      { lat: activeAddress.lat, lng: activeAddress.lng },
      restaurant.deliveryRadiusKm
    );
  }, [restaurant, orderType, activeAddress]);

  const tooManyLines = cart.items.length > MAX_ORDER_LINE_ITEMS;
  const subtotal = useMemo(() => computeCartSubtotal(cart.items), [cart.items]);
  const deliveryFee = restaurant ? computeDeliveryFeeForType(restaurant, orderType) : 0;
  const total = Math.round((subtotal + deliveryFee) * 100) / 100;
  const cartFingerprint = useMemo(
    () => computeCartFingerprint(cart.items, orderType),
    [cart.items, orderType]
  );
  const isDuplicateWarningVisible = useMemo(() => {
    if (!recentOrderRecord || cart.items.length === 0) return false;
    if (dismissedFingerprint === cartFingerprint) return false;
    return isRecentDuplicateCart(recentOrderRecord, cartFingerprint);
  }, [recentOrderRecord, cart.items.length, dismissedFingerprint, cartFingerprint]);

  const hasHardBlocker = Boolean(revalidation?.hasHardBlocker);
  const hasPriceChange = Boolean(revalidation?.hasPriceChange);
  const orderingBlocked = Boolean(revalidation?.orderingBlocked);

  const phoneValid = isValidCustomerPhone(customerPhone);
  const nameValid = customerName.trim().length >= 1 && customerName.trim().length <= 120;
  const capabilityOk = restaurant
    ? orderType === OrderType.DELIVERY
      ? restaurant.supportsDelivery
      : restaurant.supportsTakeaway
    : false;
  const deliveryReady =
    orderType === OrderType.TAKEAWAY ||
    (activeAddress !== null && Boolean(radiusCheck?.validCoords && radiusCheck.withinRadius));

  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  }, []);

  const handleGoogleSignIn = useCallback(async () => {
    clearAuthError();
    setSignInAttemptedFailed(false);
    const signedIn = await signInGoogle();
    if (!signedIn) {
      setSignInAttemptedFailed(true);
      return;
    }
    setNeedsReauth(false);
  }, [clearAuthError, signInGoogle]);

  const handleAcceptPrices = useCallback(() => {
    if (!revalidation) return;
    const next = applyRevalidatedPrices(cart, revalidation);
    if (next.restaurantId) saveCart(next);
    setCart(next);
    setRevalidation(revalidateCart(next, restaurant, items));
  }, [cart, items, restaurant, revalidation]);

  const handleUseCurrentLocation = useCallback(() => {
    setGeoNotice(null);
    if (!('geolocation' in navigator)) {
      setGeoNotice('Geolocation is not supported in this browser. Enter latitude and longitude manually below.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setAddrLat(position.coords.latitude.toFixed(6));
        setAddrLng(position.coords.longitude.toFixed(6));
        setGeoNotice('Current location captured. Verify your flat/house and street below.');
        setLocating(false);
      },
      () => {
        setGeoNotice(
          'Location permission denied or unavailable (common inside Instagram’s browser). Enter latitude and longitude manually below, or switch to Takeaway.'
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }, []);

  const handlePlaceOrder = useCallback(async () => {
    if (submittingRef.current) return;
    if (!restaurant || !user || claims.isDeactivated) return;
    if (cart.items.length === 0 || tooManyLines) return;
    if (!nameValid || !phoneValid || !capabilityOk || !deliveryReady) return;

    submittingRef.current = true;
    setSubmitting(true);
    setCheckingExisting(false);
    setSubmitError(null);
    setNetworkUncertain(false);
    setNeedsReauth(false);

    try {
      // Fresh server revalidation immediately before order creation
      const freshCheck = await runLiveRevalidation(cart);
      if (!freshCheck) {
        setSubmitError(
          'Could not verify live menu and restaurant availability right now. Check your connection and retry.'
        );
        return;
      }
      if (freshCheck.orderingBlocked || freshCheck.hasHardBlocker || freshCheck.hasPriceChange) {
        setSubmitError(
          'Menu availability or prices changed. Review the alert above before placing your order.'
        );
        return;
      }

      const activeRequestId = requestId || getOrCreateCheckoutRequestId(restaurant.id);
      if (!requestId) setRequestId(activeRequestId);

      const cleanAddress =
        orderType === OrderType.DELIVERY && activeAddress
          ? sanitizeDeliveryAddress(activeAddress)
          : null;

      const payload = buildPendingOrderPayload({
        requestId: activeRequestId,
        customerId: user.uid,
        customerName,
        customerPhone,
        orderType,
        address: cleanAddress,
        cartItems: cart.items,
        restaurant,
      });

      const outcome = await submitOrderWithIdempotency(
        restaurant.id,
        payload,
        {
          writeOrder: createPendingOrderDoc,
          readOrder: getCustomerOrderByIdForRetry,
        },
        () => setCheckingExisting(true)
      );

      if (outcome.status === 'created' || outcome.status === 'already_exists') {
        // Best-effort profile save (must never block confirmation after order exists)
        const nextAddresses =
          cleanAddress ? upsertSavedAddresses(savedAddresses, cleanAddress) : savedAddresses;
        const normalizedPhone = normalizeCustomerPhone(customerPhone);
        const trimmedName = customerName.trim().slice(0, 120);

        await Promise.allSettled([
          upsertOwnUserProfile({
            uid: user.uid,
            name: trimmedName,
            phone: normalizedPhone,
            email: user.email ?? '',
          }),
          upsertTenantCustomerProfile(restaurant.id, {
            uid: user.uid,
            name: trimmedName,
            phone: normalizedPhone,
            savedAddresses: nextAddresses,
            lastOrderId: outcome.orderId,
          }),
        ]);

        // Clear ONLY this tenant's cart + requestId after creation/verification succeeds,
        // and store the same-device duplicate-cart fingerprint for the 5-minute window.
        saveRecentOrderFingerprint(restaurant.id, {
          orderId: outcome.orderId,
          fingerprint: cartFingerprint,
          placedAtMs: Date.now(),
          orderType,
          total: payload.total,
        });
        saveCart(clearCart(cart));
        clearCheckoutRequestId(restaurant.id);
        navigate(`/customer/${restaurant.slug}/orders/${outcome.orderId}`, { replace: true });
        return;
      }

      if (outcome.status === 'auth_expired') {
        setNeedsReauth(true);
        setSubmitError(outcome.message);
        return;
      }

      if (outcome.status === 'network_uncertain') {
        setNetworkUncertain(true);
        setSubmitError(outcome.message);
        return;
      }

      if (outcome.status === 'error') {
        setSubmitError(outcome.message);
      }
    } finally {
      setCheckingExisting(false);
      setSubmitting(false);
      submittingRef.current = false;
    }
  }, [
    restaurant,
    user,
    claims.isDeactivated,
    cart,
    tooManyLines,
    nameValid,
    phoneValid,
    capabilityOk,
    deliveryReady,
    runLiveRevalidation,
    requestId,
    orderType,
    activeAddress,
    customerName,
    customerPhone,
    savedAddresses,
    cartFingerprint,
    navigate,
  ]);

  if (loading || !authReady) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center gap-2.5 rounded-3xl border border-menu-border bg-menu-panel p-6 text-sm text-menu-muted">
          <Loader2 className="h-4 w-4 animate-spin text-menu-lime" aria-hidden="true" />
          <span>Preparing checkout...</span>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8">
        <h1 className="font-display text-xl font-semibold text-menu-text">
          Could not load checkout
        </h1>
        <p className="mt-2 text-sm text-menu-muted">{loadError}</p>
        <Link
          to={`/customer/${slug}`}
          className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to menu
        </Link>
      </section>
    );
  }

  if (!restaurant) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8">
        <h1 className="font-display text-xl font-semibold text-menu-text">Restaurant not found</h1>
        <p className="mt-2 text-sm text-menu-muted">
          We could not find an active ordering page for this link.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-menu-lime hover:text-menu-lime-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
      </section>
    );
  }

  if (cart.items.length === 0) {
    return (
      <section className="mx-auto max-w-2xl rounded-3xl border border-menu-border bg-menu-panel p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-menu-card text-menu-subtle">
          <ShoppingBag className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 font-display text-xl font-semibold text-menu-text">
          Your cart is empty
        </h1>
        <p className="mt-2 text-sm text-menu-muted">
          Add dishes from {restaurant.name} before checking out.
        </p>
        <Link
          to={`/customer/${restaurant.slug}`}
          className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-menu-lime px-6 text-sm font-semibold text-menu-canvas hover:bg-menu-lime-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Return to menu
        </Link>
      </section>
    );
  }

  const placeOrderDisabled =
    !user ||
    claims.isDeactivated ||
    tooManyLines ||
    revalidating ||
    submitting ||
    orderingBlocked ||
    hasHardBlocker ||
    hasPriceChange ||
    !nameValid ||
    !phoneValid ||
    !capabilityOk ||
    !deliveryReady;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <Link
            to={`/customer/${restaurant.slug}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-menu-lime hover:text-menu-lime-hover"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to {restaurant.name}
          </Link>
          <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-menu-text">
            Checkout
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void runLiveRevalidation(cart)}
          disabled={revalidating}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-menu-border bg-menu-card px-3.5 py-1.5 text-xs font-medium text-menu-muted hover:text-menu-text disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${revalidating ? 'animate-spin text-menu-lime' : ''}`}
            aria-hidden="true"
          />
          Re-check
        </button>
      </div>

      {/* Max 10 line items cap banner */}
      {tooManyLines && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-red-400/50 bg-red-950/40 px-4 py-3.5 text-xs text-red-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-red-200">
              Too many cart lines ({cart.items.length}/{MAX_ORDER_LINE_ITEMS} max)
            </p>
            <p className="leading-relaxed">
              Orders support up to {MAX_ORDER_LINE_ITEMS} distinct line items. Return to the menu
              and remove extra lines to continue — your cart is saved.
            </p>
          </div>
        </div>
      )}

      {/* Revalidation status / error */}
      {revalidating && (
        <div className="flex items-center gap-2 rounded-2xl border border-menu-border bg-menu-panel px-4 py-3 text-xs text-menu-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-menu-lime" aria-hidden="true" />
          <span>Verifying live prices &amp; restaurant availability...</span>
        </div>
      )}

      {revalidationError && !revalidating && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-400/40 bg-amber-950/45 px-4 py-3 text-xs text-amber-100"
        >
          <span>Could not verify live menu prices right now. Tap Re-check to retry.</span>
          <button
            type="button"
            onClick={() => void runLiveRevalidation(cart)}
            className="shrink-0 font-semibold text-amber-200 underline cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Ordering blocked banner */}
      {orderingBlocked && revalidation && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-amber-950/45 px-4 py-3.5 text-xs text-amber-100"
        >
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="font-semibold text-amber-200">
              {revalidation.availability.headline} — ordering blocked
            </p>
            <p className="mt-0.5 leading-relaxed">
              {revalidation.availability.detail} Your cart is preserved on this device.
            </p>
          </div>
        </div>
      )}

      {/* Hard line-item blocker */}
      {hasHardBlocker && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-red-400/50 bg-red-950/40 px-4 py-3.5 text-xs text-red-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
          <div>
            <p className="font-semibold text-red-200">Some items need attention</p>
            <p className="mt-0.5 leading-relaxed">
              An item in your cart became sold out, hidden, or had an option removed. Go back to
              the menu cart to edit or remove it.
            </p>
          </div>
        </div>
      )}

      {/* Price change confirmation */}
      {hasPriceChange && revalidation && (
        <div
          role="alert"
          className="rounded-2xl border border-menu-lime/45 bg-menu-lime/10 px-4 py-3.5 text-xs"
        >
          <p className="font-semibold text-menu-lime">Menu prices changed</p>
          <p className="mt-1 text-menu-text">
            Subtotal updated from{' '}
            <span className="font-mono line-through text-menu-subtle tabular-nums">
              {formatInr(revalidation.oldSubtotal)}
            </span>{' '}
            to{' '}
            <span className="font-mono font-semibold text-menu-lime tabular-nums">
              {formatInr(revalidation.newSubtotal)}
            </span>
            . Confirm before placing your order.
          </p>
          <button
            type="button"
            onClick={handleAcceptPrices}
            className="mt-3 inline-flex min-h-9 items-center rounded-full bg-menu-lime px-4 py-1.5 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover cursor-pointer"
          >
            Accept new prices
          </button>
        </div>
      )}

      {/* Step 1: In-app browser warning + Google sign-in gate */}
      {(inAppBrowser || !user || needsReauth || claims.isDeactivated) && (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-menu-text">
              1. Sign in to place order
            </h2>
            {restaurant.phone && (
              <a
                href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-menu-lime hover:text-menu-lime-hover whitespace-nowrap shrink-0"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                Call restaurant
              </a>
            )}
          </div>

          {inAppBrowser && (
            <div
              role="alert"
              className="rounded-2xl border border-amber-400/40 bg-amber-950/45 px-4 py-3 text-xs text-amber-100 space-y-2.5"
            >
              <p className="font-semibold text-amber-200">
                Open in Chrome or Safari to sign in with Google
              </p>
              <p className="leading-relaxed">
                Google blocks sign-in inside Instagram and other in-app browsers. Copy this link
                and open it in Chrome or Safari — your cart stays saved on your device.
              </p>
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-900/40 px-3.5 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-900/60 cursor-pointer"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Link copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy checkout link
                  </>
                )}
              </button>
            </div>
          )}

          {claims.isDeactivated ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-red-400/50 bg-red-950/40 px-4 py-3.5 text-xs text-red-100"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-red-200">Account deactivated</p>
                <p className="leading-relaxed">
                  This account cannot place orders. Contact the restaurant directly at{' '}
                  {restaurant.phone || 'their phone number'}.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-menu-muted">
                {needsReauth
                  ? 'Your session expired. Sign in with Google again — your cart and request ID are preserved.'
                  : 'Continue with Google to attach this order to your account. Your cart stays intact.'}
              </p>

              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={authBusy}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-menu-lime px-5 text-sm font-semibold text-menu-canvas transition-all duration-100 hover:bg-menu-lime-hover active:scale-[0.98] disabled:opacity-55 cursor-pointer"
              >
                {authBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Signing in...
                  </>
                ) : signInAttemptedFailed || needsReauth ? (
                  'Retry Google sign-in'
                ) : (
                  'Continue with Google'
                )}
              </button>

              {(authError || signInAttemptedFailed) && (
                <div
                  role="alert"
                  className="rounded-2xl border border-amber-400/40 bg-amber-950/45 px-4 py-3 text-xs text-amber-100 space-y-2"
                >
                  <p>{authError || 'Google sign-in was cancelled or blocked. Your cart is safe.'}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyLink()}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 px-3 py-1 font-medium text-amber-100 cursor-pointer"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      {copiedLink ? 'Copied' : 'Open in Chrome/Safari (copy link)'}
                    </button>
                    {restaurant.phone && (
                      <a
                        href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 px-3 py-1 font-medium text-amber-100"
                      >
                        <Phone className="h-3 w-3" aria-hidden="true" />
                        {restaurant.phone}
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Step 2: Details & Order Type */}
      {user && !claims.isDeactivated && (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-menu-text">
              Your details &amp; fulfilment
            </h2>
            <span className="inline-flex items-center gap-1 text-[11px] text-menu-lime">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {user.email || 'Signed in'}
            </span>
          </div>

          {profileLoading && (
            <p className="text-xs text-menu-subtle">Loading saved details...</p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="checkout-name"
                className="text-xs font-medium text-menu-muted"
              >
                Full name
              </label>
              <input
                id="checkout-name"
                type="text"
                maxLength={120}
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
                placeholder="Your name"
                className="mt-1.5 w-full rounded-2xl border border-menu-border bg-menu-card px-4 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
              />
            </div>

            <div>
              <label
                htmlFor="checkout-phone"
                className="text-xs font-medium text-menu-muted"
              >
                Phone number (unverified)
              </label>
              <input
                id="checkout-phone"
                type="tel"
                maxLength={20}
                value={customerPhone}
                onChange={(event) => setCustomerPhone(event.target.value)}
                placeholder="+91 98765 43210"
                className="mt-1.5 w-full rounded-2xl border border-menu-border bg-menu-card px-4 py-2.5 text-sm font-mono text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
              />
              {customerPhone.trim().length > 0 && !phoneValid && (
                <p className="mt-1 text-[11px] text-amber-300">
                  Enter a valid 10–15 digit phone number.
                </p>
              )}
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <p className="text-xs font-medium text-menu-muted">Order type</p>
            <div className="flex flex-wrap gap-2">
              {restaurant.supportsDelivery && (
                <button
                  type="button"
                  onClick={() => setOrderType(OrderType.DELIVERY)}
                  aria-pressed={orderType === OrderType.DELIVERY}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition-all duration-100 cursor-pointer ${
                    orderType === OrderType.DELIVERY
                      ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                      : 'border-menu-border bg-menu-card text-menu-text hover:border-menu-subtle'
                  }`}
                >
                  <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                  Delivery · {formatInr(restaurant.deliveryFee)}
                </button>
              )}
              {restaurant.supportsTakeaway && (
                <button
                  type="button"
                  onClick={() => setOrderType(OrderType.TAKEAWAY)}
                  aria-pressed={orderType === OrderType.TAKEAWAY}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition-all duration-100 cursor-pointer ${
                    orderType === OrderType.TAKEAWAY
                      ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                      : 'border-menu-border bg-menu-card text-menu-text hover:border-menu-subtle'
                  }`}
                >
                  <Store className="h-3.5 w-3.5" aria-hidden="true" />
                  Takeaway · Free
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Step 3: Delivery address + Haversine check */}
      {user && !claims.isDeactivated && orderType === OrderType.DELIVERY && restaurant.supportsDelivery && (
        <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-menu-text">
              Delivery address
            </h2>
            <span className="font-mono text-[11px] text-menu-subtle tabular-nums">
              Max radius: {restaurant.deliveryRadiusKm} km
            </span>
          </div>

          {savedAddresses.length > 0 && (
            <div className="space-y-2">
              {savedAddresses.map((addr, idx) => {
                const selected = selectedAddressIdx === idx;
                return (
                  <button
                    key={`${addr.flatOrHouse}-${addr.street}-${idx}`}
                    type="button"
                    onClick={() => setSelectedAddressIdx(idx)}
                    className={`w-full rounded-2xl border p-3.5 text-left text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'border-menu-lime bg-menu-lime/10 text-menu-text'
                        : 'border-menu-border bg-menu-card text-menu-muted hover:border-menu-subtle'
                    }`}
                  >
                    <p className="font-semibold text-menu-text">
                      {addr.label || `Saved address ${idx + 1}`}
                    </p>
                    <p className="mt-0.5">
                      {addr.flatOrHouse}, {addr.street}
                      {addr.landmark ? ` (Near ${addr.landmark})` : ''}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-menu-subtle tabular-nums">
                      {addr.lat.toFixed(4)}, {addr.lng.toFixed(4)}
                    </p>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSelectedAddressIdx('new')}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                  selectedAddressIdx === 'new'
                    ? 'border-menu-lime bg-menu-lime text-menu-canvas'
                    : 'border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                Add new address
              </button>
            </div>
          )}

          {selectedAddressIdx === 'new' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="addr-label" className="text-xs font-medium text-menu-muted">
                    Label (optional)
                  </label>
                  <input
                    id="addr-label"
                    type="text"
                    maxLength={60}
                    value={addrLabel}
                    onChange={(event) => setAddrLabel(event.target.value)}
                    placeholder="Home / Office"
                    className="mt-1.5 w-full rounded-2xl border border-menu-border bg-menu-card px-4 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
                  />
                </div>
                <div>
                  <label htmlFor="addr-flat" className="text-xs font-medium text-menu-muted">
                    Flat / House no.
                  </label>
                  <input
                    id="addr-flat"
                    type="text"
                    maxLength={200}
                    value={addrFlat}
                    onChange={(event) => setAddrFlat(event.target.value)}
                    placeholder="12B, Orchid Residency"
                    className="mt-1.5 w-full rounded-2xl border border-menu-border bg-menu-card px-4 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="addr-street" className="text-xs font-medium text-menu-muted">
                  Street / Area
                </label>
                <input
                  id="addr-street"
                  type="text"
                  maxLength={200}
                  value={addrStreet}
                  onChange={(event) => setAddrStreet(event.target.value)}
                  placeholder="100 Feet Road, Indiranagar"
                  className="mt-1.5 w-full rounded-2xl border border-menu-border bg-menu-card px-4 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
                />
              </div>

              <div>
                <label htmlFor="addr-landmark" className="text-xs font-medium text-menu-muted">
                  Landmark (optional)
                </label>
                <input
                  id="addr-landmark"
                  type="text"
                  maxLength={200}
                  value={addrLandmark}
                  onChange={(event) => setAddrLandmark(event.target.value)}
                  placeholder="Opposite Metro Pillar 45"
                  className="mt-1.5 w-full rounded-2xl border border-menu-border bg-menu-card px-4 py-2.5 text-sm text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
                />
              </div>

              <div className="space-y-2 rounded-2xl border border-menu-border bg-menu-card/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-menu-text">Location coordinates</p>
                  <button
                    type="button"
                    onClick={handleUseCurrentLocation}
                    disabled={locating}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-menu-lime/15 px-3 py-1 text-xs font-semibold text-menu-lime hover:bg-menu-lime/25 disabled:opacity-50 cursor-pointer"
                  >
                    {locating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Use my current location
                  </button>
                </div>

                {geoNotice && (
                  <p className="text-[11px] leading-relaxed text-amber-200">{geoNotice}</p>
                )}

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label htmlFor="addr-lat" className="text-[11px] text-menu-subtle">
                      Latitude
                    </label>
                    <input
                      id="addr-lat"
                      type="number"
                      step="any"
                      value={addrLat}
                      onChange={(event) => setAddrLat(event.target.value)}
                      placeholder="12.9716"
                      className="mt-1 w-full rounded-xl border border-menu-border bg-menu-panel px-3 py-2 font-mono text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
                    />
                  </div>
                  <div>
                    <label htmlFor="addr-lng" className="text-[11px] text-menu-subtle">
                      Longitude
                    </label>
                    <input
                      id="addr-lng"
                      type="number"
                      step="any"
                      value={addrLng}
                      onChange={(event) => setAddrLng(event.target.value)}
                      placeholder="77.5946"
                      className="mt-1 w-full rounded-xl border border-menu-border bg-menu-panel px-3 py-2 font-mono text-xs text-menu-text placeholder:text-menu-subtle focus:border-menu-lime focus:outline-none focus:ring-1 focus:ring-menu-lime"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Haversine radius status */}
          {radiusCheck && (
            <div
              role={radiusCheck.withinRadius ? 'status' : 'alert'}
              className={`rounded-2xl border px-4 py-3 text-xs ${
                radiusCheck.withinRadius
                  ? 'border-menu-lime/40 bg-menu-lime/10 text-menu-lime'
                  : 'border-red-400/50 bg-red-950/40 text-red-100'
              }`}
            >
              {!radiusCheck.validCoords ? (
                <p>Enter valid latitude (−90 to 90) and longitude (−180 to 180) coordinates.</p>
              ) : radiusCheck.withinRadius ? (
                <p className="font-medium tabular-nums">
                  Within delivery radius · {radiusCheck.distanceKm} km from {restaurant.name} (max{' '}
                  {radiusCheck.radiusKm} km).
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="font-semibold text-red-200 tabular-nums">
                    Outside delivery radius ({radiusCheck.distanceKm} km away; limit is{' '}
                    {radiusCheck.radiusKm} km).
                  </p>
                  {restaurant.supportsTakeaway && (
                    <button
                      type="button"
                      onClick={() => setOrderType(OrderType.TAKEAWAY)}
                      className="inline-flex min-h-8 items-center rounded-full bg-menu-lime px-3.5 py-1 text-xs font-semibold text-menu-canvas hover:bg-menu-lime-hover cursor-pointer"
                    >
                      Switch to Takeaway instead
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Step 4: Summary & Place Order */}
      <section className="rounded-3xl border border-menu-border bg-menu-panel p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-menu-text">Order summary</h2>
          <span className="font-mono text-[11px] text-menu-subtle tabular-nums">
            {cart.items.length}/{MAX_ORDER_LINE_ITEMS} lines
          </span>
        </div>

        <ul className="divide-y divide-menu-border/70 text-xs">
          {cart.items.map((line) => (
            <li key={line.lineId} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="font-medium text-menu-text">
                  <span className="font-mono text-menu-lime tabular-nums">{line.quantity}×</span>{' '}
                  {line.name}
                </p>
                {(line.sizeLabel || line.addons.length > 0) && (
                  <p className="mt-0.5 text-menu-muted">
                    {[line.sizeLabel, ...line.addons.map((a) => `+ ${a.label}`)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                {line.note && (
                  <p className="mt-0.5 italic text-menu-subtle">Note: {line.note}</p>
                )}
              </div>
              <p className="shrink-0 font-mono font-semibold text-menu-text tabular-nums">
                {formatInr(line.lineTotal)}
              </p>
            </li>
          ))}
        </ul>

        <dl className="space-y-1.5 border-t border-menu-border pt-3 text-xs">
          <div className="flex justify-between">
            <dt className="text-menu-muted">Subtotal</dt>
            <dd className="font-mono text-menu-text tabular-nums">{formatInr(subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-menu-muted">
              {orderType === OrderType.DELIVERY ? 'Delivery fee' : 'Takeaway'}
            </dt>
            <dd className="font-mono text-menu-text tabular-nums">{formatInr(deliveryFee)}</dd>
          </div>
          <div className="flex justify-between border-t border-menu-border/70 pt-2 text-sm font-semibold">
            <dt className="text-menu-text">Total</dt>
            <dd className="font-mono text-menu-lime tabular-nums">{formatInr(total)}</dd>
          </div>
        </dl>

        <div className="rounded-2xl border border-menu-border bg-menu-card/60 px-4 py-3 text-xs text-menu-muted space-y-1">
          <p className="font-semibold text-menu-text">
            Payment: {orderType === OrderType.DELIVERY ? 'Cash on Delivery' : 'Pay at pickup'}
          </p>
          <p>
            Orders can be cancelled only while <strong className="text-menu-text">Pending</strong>.
            Keep this page open after placing to see updates.
          </p>
        </div>

        {checkingExisting && (
          <div className="flex items-center gap-2 rounded-2xl border border-menu-lime/40 bg-menu-lime/10 px-4 py-3 text-xs text-menu-lime">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Checking whether your order was already received...</span>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-400/40 bg-amber-950/45 px-4 py-3 text-xs text-amber-100 space-y-1.5"
          >
            <p>{submitError}</p>
            {restaurant.phone && (
              <p>
                Need help? Call{' '}
                <a
                  href={`tel:${restaurant.phone.replace(/\s+/g, '')}`}
                  className="font-semibold text-amber-200 underline"
                >
                  {restaurant.phone}
                </a>
                .
              </p>
            )}
          </div>
        )}

        {isDuplicateWarningVisible && recentOrderRecord && (
          <div
            role="status"
            className="rounded-2xl border border-amber-400/45 bg-amber-950/45 px-4 py-3.5 text-xs text-amber-100 space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-amber-200">
                  Similar order placed recently on this device
                </p>
                <p className="leading-relaxed text-amber-100/90">
                  You placed the same items as{' '}
                  <span className="font-mono font-semibold text-amber-200">
                    #{recentOrderRecord.orderId.slice(-8)}
                  </span>{' '}
                  within the last 5 minutes. You can check that order or continue placing a new one.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Link
                to={`/customer/${restaurant.slug}/orders/${recentOrderRecord.orderId}`}
                className="inline-flex min-h-8 items-center rounded-full border border-amber-300/45 bg-amber-900/40 px-3.5 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-900/60"
              >
                View previous order
              </Link>
              <button
                type="button"
                onClick={() => setDismissedFingerprint(cartFingerprint)}
                className="inline-flex min-h-8 items-center rounded-full px-3 py-1 text-xs font-semibold text-amber-200 underline hover:text-amber-100 cursor-pointer"
              >
                Place order anyway
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handlePlaceOrder()}
          disabled={placeOrderDisabled}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-menu-lime px-6 text-sm font-semibold text-menu-canvas transition-all duration-100 hover:bg-menu-lime-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {checkingExisting ? 'Checking result...' : 'Placing order...'}
            </>
          ) : networkUncertain ? (
            `Retry safely · ${formatInr(total)}`
          ) : (
            `Place order · ${formatInr(total)}`
          )}
        </button>

        {requestId && (
          <p className="text-center font-mono text-[10px] text-menu-subtle">
            Request ID: {requestId}
          </p>
        )}
      </section>
    </div>
  );
}
