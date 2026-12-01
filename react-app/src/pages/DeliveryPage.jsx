import {getStripeAvailability,startStripeDeliveryCheckout,hasStripeCheckout} from "@/data/stripeConnectDeliveryCheckout";
import { useEffect, useMemo, useRef, useState } from "react";
import "@/ui/react-port-delivery.css";
import "@/ui/react-port-delivery-account.css";
import "@/ui/companion-qr.css";
import { showAppToast } from "@/ui/toast-top-layer";
import { createPortal, flushSync } from "react-dom";
import { PageReadyOverlay } from "@/components/PageReadyOverlay";
import { DeliveryCheckoutReviewDialog } from "@/components/DeliveryCheckoutReviewDialog";
import { rememberDeliveryCheckout } from "@/utils/deliveryCheckoutHandoff.mjs";
import { useNavigate, useParams } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import { sweetConfirm } from "@/components/sweetDialog";
import { DeliveryLocationPicker } from "@/components/DeliveryLocationPicker";
import { DeliveryAddArtwork, DeliveryEditArtwork, DeliveryDeleteArtwork } from "@/components/DeliveryCustomIcons";
import { StoreBrandMark, brandedHeroStyle } from "@/components/StoreHeroBranding";
import {
  PublicCartList, PublicMenuCatalog, PublicStorefrontFooter, PublicStorefrontHeader, showStorefrontToast,
} from "@/components/PublicStorefront";
import {
  checkDeliveryStoreIsOpen, createPublicDeliveryOrder, deliveryFreeGiftActive, loadPublicStorefront, normalizeDeliveryFreeGift,
  preparePublicOrderId, resolvePublicTenant, uploadPublicPaymentSlip, watchPublicStoreSettings,
} from "@/data/publicStorefrontData";
import {
  getDeliveryCustomerFavorites, getDeliveryCustomerProfile, loginDeliveryCustomerWithGoogle,
  logoutDeliveryCustomer, saveDeliveryCustomerFavorites, saveDeliveryCustomerProfile,
  watchDeliveryCustomerAuth, callDeliveryCustomerStripeCheckout,
} from "@/data/customerDeliveryData";
import { functions } from "@/firebase/client";
import { useI18n } from "@/i18n/I18nProvider";
import { useParityPage } from "@/hooks/useParityPage";
import { generatePromptPayPayload } from "@/utils/promptPay";
import { calculateDeliveryDiscount } from "@/utils/deliveryDiscountTiers.mjs";
import { qrDataUrl } from "@/utils/localQr";
import { ThaiPaymentQR, preloadThaiPaymentArtwork } from "@/components/ThaiPaymentQR";
import { svgQrPngBlob } from "@/utils/downloadQrPng";
import { validDeliveryLocation as normalizeLocation, matchGpsSavedAddress, validatedGpsFix } from "@/utils/deliveryLocationPolicy";
import { lalamoveQuoteNeedsRefresh, refreshLalamoveCheckoutQuote } from "@/utils/lalamoveCheckoutQuote";
import { routeRequestKey, currentDeliveryRouteState, quoteFailureDetail } from "@/utils/deliveryRouteState.mjs";
import { getDeliveryOpeningStatus } from "@/utils/deliveryOpeningHours";
import {
  isSupportedRetrySlip, slipUploadPercent, slipUploadAnimatedPercent,
  slipUploadDisplayHoldMs,
} from "@/utils/slipUploadProgress.mjs";

const computeDeliveryRoute = httpsCallable(functions, "computeDeliveryRoute");
const quotePublicLalamoveDelivery = httpsCallable(functions, "quotePublicLalamoveDelivery");
const publicNotificationAvailability = httpsCallable(functions, "getPublicDeliveryNotificationAvailability");
const publicCompanionQrAvailability = httpsCallable(functions, "getPublicCompanionQrAvailability");
const verifyDeliveryPaymentSlip = httpsCallable(functions, "verifyDeliveryPaymentSlip", { timeout: 70000 });
function normalizePhone(value) {
  return String(value || "").replace(/\D/g, "");
}
function newAddressId() {
  return typeof crypto?.randomUUID === "function"
    ? crypto.randomUUID()
    : "address-" + Date.now() + "-" + Math.random().toString(36).slice(2, 12);
}
function normalizeZones(settings = {}) {
  const custom = Array.isArray(settings.deliveryFeeOptions) ? settings.deliveryFeeOptions : [];
  const configuredMax = Number(settings.deliveryMaxDistanceKm);
  const legacy = {
    "distance-0-2": 2, nearby: 2, "distance-2-5": 5, general: 5,
    "distance-5-plus": Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 10,
    far: Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 10,
  };
  let tier = 0;
  const rows = custom.map((option, index) => {
    const id = String(option?.id || option?.key || "fee-" + (index + 1));
    const pickup = id === "pickup";
    const explicit = Number(option?.maxDistanceKm ?? option?.distanceKm ?? option?.maxDistance);
    const fallback = [2, 5, 10];
    const maxDistanceKm = pickup ? null : (
      Number.isFinite(explicit) && explicit > 0
        ? explicit
        : legacy[id] || fallback[tier] || 10 + Math.max(0, tier - 2) * 5
    );
    if (!pickup) tier += 1;
    return {
      id,
      label: String(option?.label || option?.name || "").trim() || (pickup ? "รับที่ร้าน" : id),
      fee: pickup ? 0 : Math.max(0, Number(option?.fee ?? option?.amount ?? 0) || 0),
      maxDistanceKm,
    };
  });
  if (rows.length) return rows;
  return [
    { id: "distance-0-2", label: "0-2 km", fee: 10, maxDistanceKm: 2 },
    { id: "distance-2-5", label: "2-5 km", fee: 30, maxDistanceKm: 5 },
    { id: "distance-5-plus", label: "5+ km", fee: 50, maxDistanceKm: Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 10 },
  ];
}
function freeShippingConfig(settings = {}) {
  const row = settings?.deliveryPromotion?.freeShipping || {};
  return {
    enabled: row.enabled === true,
    minimumSubtotal: Math.max(0, Number(row.minimumSubtotal || 0) || 0),
  };
}
function deliveryErrorMessage(error, t, settings) {
  const detail = String(error?.details?.providerError || error?.serverResponse?.providerError || error?.message || error?.code || "");
  if(detail.includes("CONNECT_CHECKOUT_REQUIRES_REVIEW"))return "ยังไม่สามารถยืนยันสถานะ Stripe Checkout ได้ กรุณาตรวจสอบรายการเดิมก่อนชำระใหม่";
  if(detail.includes("CONNECT_PREVIOUS_CHECKOUT_CLOSED"))return "ตรวจสอบรายการเดิมแล้ว ไม่พบการชำระเงิน กรุณาลองอีกครั้ง";
  if(detail.includes("CONNECT_CHECKOUT_REJECTED"))return "Stripe ไม่สามารถสร้างรายการชำระเงินได้ กรุณาลองอีกครั้ง";
  if (detail.includes("DELIVERY_STORE_CLOSED") || detail.includes("DELIVERY_STORE_STATUS_UNAVAILABLE")) {
    return t("delivery.opening_hours.order_unavailable");
  }
  if (detail.includes("ERR_OUT_OF_SERVICE_AREA")) return t("delivery.checkout.distance.lalamove_out_of_service_area");
  if (detail.includes("LALAMOVE_COD_UNAVAILABLE")) return t("delivery.checkout.distance.lalamove_cod_unavailable");
  if (detail.includes("LALAMOVE_QUOTATION_FAILED") || detail.includes("LALAMOVE_QUOTATION_INVALID") || detail === "LALAMOVE") return t("delivery.checkout.distance.lalamove_unavailable");
  if (detail.includes("DELIVERY_FREE_GIFT_LIMIT_EXCEEDED")) {
    return t("delivery.checkout.promotion.gift_limit", { max: normalizeDeliveryFreeGift(settings).maxSelectableItems });
  }
  if (detail.includes("DELIVERY_FREE_GIFT_REQUIRED")) return t("delivery.checkout.promotion.gift_required");
  if (detail.includes("DELIVERY_FREE_GIFT_INVALID")) return t("delivery.checkout.promotion.gift_invalid");
  if (detail.includes("DELIVERY_FREE_GIFT_NOT_AVAILABLE")) return t("delivery.checkout.promotion.gift_unavailable");
  if (detail.includes("SLIP_TOO_LARGE")) return t("delivery.checkout.payment.slip_too_large");
  if (detail.includes("storage/unauthorized")) return t("delivery.checkout.errors.storage_unauthorized");
  if (detail.includes("storage/retry-limit-exceeded")) return t("delivery.checkout.errors.storage_retry");
  if (detail.includes("storage/canceled")) return t("delivery.checkout.errors.storage_cancelled");
  return t("delivery.checkout.errors.submit_failed", { code: detail || "UNKNOWN_ERROR" });
}
function prettyDate(value = "") {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? match[3] + "/" + match[2] + "/" + match[1] : "";
}

export function DeliveryPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const { t, locale, formatNumber } = useI18n();
  const stylesReady = useParityPage({
    title: t("delivery.checkout.meta_title"),
    bodyClass: "order-delivery-workspace delivery-page customer-order-page",
    styles: [
      "app.css", "menu-qr.css", "payment-slip.css", "menu-pagination.css", "delivery-addresses.css", "store-hero-branding.css",
      "delivery-location-map.css", "delivery-promotions.css", "icons.css", "pos-refresh.css",
      "public-menu-image-frame.css", "mobile-menu-scroll.css", "delivery-payment-lock.css", "sweet-dialog.css",
      "order-delivery-workspace-theme.css", "delivery-google-normal-button.css",
      "delivery-google-font-mobile-spacing.css", "delivery-favorites.css", "shared-responsive.css",
    ],
  });

  const [tenant, setTenant] = useState(null);
  const [settings, setSettings] = useState({});
  const [settingsLiveReady, setSettingsLiveReady] = useState(false);
  const [settingsLiveError, setSettingsLiveError] = useState(false);
  const [openingClock, setOpeningClock] = useState(() => Date.now());
  const [menus, setMenus] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [activeCategory, setActiveCategory] = useState("__all__");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [cart, setCart] = useState([]);
  const [favoriteIds, setFavoriteIds] = useState(new Set());

  const [customerUser, setCustomerUser] = useState(null);
  const [profile, setProfile] = useState({ displayName: "", phone: "", addresses: [] });
  const [profileLoading, setProfileLoading] = useState(true);
  // Keep the Delivery DOM mounted when a Google identity changes on mobile.
  const [customerProfileInitialized, setCustomerProfileInitialized] = useState(false);
  const [customerBusy, setCustomerBusy] = useState("");
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [addressEditor, setAddressEditor] = useState(null);
  const [addressEditorError, setAddressEditorError] = useState("");
  const savedAddresses = Array.isArray(profile.addresses) ? profile.addresses : [];

  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryLocation, setDeliveryLocation] = useState(null);
  const locationSourceRef = useRef("");
  const [initialGps, setInitialGps] = useState({ status: "pending", point: null, accuracy: null });
  const [addressAuthRevision, setAddressAuthRevision] = useState(0);
  const gpsRequestedForAddressContextRef = useRef("");
  const [rawRouteState, setRouteState] = useState({ pending: false, route: null, quote: null, error: "" });
  const [routeRevision, setRouteRevision] = useState(0);
  const [manualZoneId, setManualZoneId] = useState("");
  const [freeGiftIds, setFreeGiftIds] = useState(new Set());
  const [orderNote, setOrderNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [stripeAvailability,setStripeAvailability]=useState(false);
  const [slipFile, setSlipFile] = useState(null);
  const [slipPreview, setSlipPreview] = useState("");
  const [slipUploadPercentValue, setSlipUploadPercentValue] = useState(0);
  const [slipUploadPhase, setSlipUploadPhase] = useState("idle");
  const stagedCheckoutSlipRef = useRef(null);
  const stageAliveRef = useRef(true);
  const [paymentLocked, setPaymentLocked] = useState(false);
  const [companionQrAvailability,setCompanionQrAvailability]=useState({tenantId:"",status:"loading"});
  const [companionQrRevision,setCompanionQrRevision]=useState(0);
  const [notificationAvailability,setNotificationAvailability]=useState(null);
  const [lockedTotal, setLockedTotal] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const submitBusyRef = useRef(false);
  const preparedQuoteRef = useRef(null);
  const [checkoutReviewOpen, setCheckoutReviewOpen] = useState(false);
  const [promptPayPng, setPromptPayPng] = useState({ source: "", url: "" });

  // Full-screen editor avoids crowding the narrow delivery sidebar.
  useEffect(() => {
    if (!addressEditor) return undefined;
    setAddressEditorError("");
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    const onKeyDown = event => {
      if (event.key === "Escape" && customerBusy !== "address") setAddressEditor(null);
    };
    document.getElementById("addressLabel")?.focus();
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.documentElement.style.overflow = previous;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [Boolean(addressEditor), customerBusy]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setLoadError("");
      try {
        const nextTenant = await resolvePublicTenant(slug);
        const catalog = await loadPublicStorefront(nextTenant);
        if (!alive) return;
        setTenant(nextTenant);
        setSettings(catalog.settings || {});
        setMenus(catalog.menus || []);
        const zones = normalizeZones(catalog.settings || {}).filter(zone => zone.id !== "pickup");
        setManualZoneId(zones[0]?.id || "");
      } catch (error) {
        console.error("DELIVERY_REACT_LOAD_FAILED", error);
        if (alive) setLoadError(t("delivery.checkout.errors.tenant_not_ready"));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [slug]);

  // QR availability is a server decision. A failed or denied request is
  // not permission to switch the customer to the older pay-first workflow.
  useEffect(()=>{
    let alive=true;
    const tenantId=tenant?.id||"";
    setCompanionQrAvailability({tenantId,status:"loading"});
    if(!tenantId)return()=>{alive=false};
    publicCompanionQrAvailability({tenantId}).then(({data})=>{
      if(!alive)return;
      const ready=data?.enabled===true&&data.mode==="confirmed_order_5m"&&
        ["self","lalamove"].includes(String(data?.provider||""))&&data.paymentMethod==="promptpay";
      setCompanionQrAvailability({tenantId,status:ready?"ready":"unavailable",provider:ready?data.provider:""});
    }).catch(()=>{
      if(alive)setCompanionQrAvailability({tenantId,status:"error"});
    });
    return()=>{alive=false};
  },[tenant?.id,companionQrRevision]);

  useEffect(()=>{
    let alive=true;setNotificationAvailability(null);
    if(!tenant?.id)return()=>{alive=false;};
    publicNotificationAvailability({tenantId:tenant.id}).then(({data})=>{
      if(alive&&data?.enabled===true&&data.mode==="notification_first"&&data.demoOnly===true&&data.paymentVerified===false)
        setNotificationAvailability({...data,tenantId:tenant.id});
    }).catch(()=>{});
    return()=>{alive=false;};
  },[tenant?.id,settings?.promptPayId,settings?.deliveryProvider,settings?.deliveryPromptPayEnabled]);

  // Live settings update the storefront immediately after an emergency
  // close/reopen. Time-based transitions also tick without a page reload.
  useEffect(() => {
    if (!tenant) return undefined;
    let alive = true;
    setSettingsLiveReady(false);
    setSettingsLiveError(false);
    const unsubscribe = watchPublicStoreSettings(tenant, updated => {
      if (!alive) return;
      setSettings(updated);
      setSettingsLiveReady(true);
      setSettingsLiveError(false);
    }, error => {
      console.error("DELIVERY_STORE_HOURS_LISTENER_FAILED", error);
      if (alive) { setSettingsLiveError(true); setSettingsLiveReady(true); }
    });
    return () => { alive = false; unsubscribe?.(); };
  }, [tenant?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setOpeningClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!tenant) return undefined;
    let alive = true;
    let authSequence = 0;
    setCustomerProfileInitialized(false);
    const stop = watchDeliveryCustomerAuth(async user => {
      if (!alive) return;
      const sequence = ++authSequence;
      // Change only checkout/address context, never menu/cart DOM or scroll.
      locationSourceRef.current = "";
      setSelectedAddressId("");
      setDeliveryAddress("");
      setDeliveryLocation(null);
      setRecipientName("");
      setRecipientPhone("");
      setAddressEditor(null);
      setInitialGps({ status: "pending", point: null, accuracy: null });
      setCustomerUser(user);
      setProfileLoading(true);
      try {
        // Firebase favorites deliberately merges guest + cloud favorites and
        // may persist that merge. Preserve it while synchronizing a new
        // account's saved addresses (do not transplant the Go profile API).
        const [nextProfile, favorites] = await Promise.all([
          getDeliveryCustomerProfile(tenant, user),
          getDeliveryCustomerFavorites(tenant, user),
        ]);
        if (!alive || sequence !== authSequence) return;
        const resolvedProfile = nextProfile || { displayName: "", phone: "", addresses: [] };
        setProfile(resolvedProfile);
        setFavoriteIds(new Set(favorites || []));
        setRecipientName(resolvedProfile.displayName || "");
        setRecipientPhone(resolvedProfile.phone || "");
        setAddressAuthRevision(current => current + 1);
      } catch (error) {
        if (!alive || sequence !== authSequence) return;
        console.error("DELIVERY_CUSTOMER_PROFILE_LOAD_FAILED", error);
        setProfile({ displayName: "", phone: "", addresses: [] });
        setFavoriteIds(new Set());
        setInitialGps({ status: "unavailable", point: null, accuracy: null });
      } finally {
        if (alive && sequence === authSequence) {
          setProfileLoading(false);
          setCustomerProfileInitialized(true);
        }
      }
    });
    return () => { alive = false; ++authSequence; stop?.(); };
  }, [tenant?.id]);

  // Refresh GPS only after the confirmed identity's address book has loaded.
  // Do not force an unmount or override an explicit manual pin selection.
  useEffect(() => {
    if (!tenant?.id || profileLoading || !addressAuthRevision) return undefined;
    const contextKey = tenant.id + ":" + addressAuthRevision;
    if (gpsRequestedForAddressContextRef.current === contextKey) return undefined;
    gpsRequestedForAddressContextRef.current = contextKey;
    let active = true;
    if (!window.isSecureContext || !navigator.geolocation?.getCurrentPosition) {
      setInitialGps({ status: "unavailable", point: null, accuracy: null });
      return undefined;
    }
    navigator.geolocation.getCurrentPosition(position => {
      if (!active) return;
      const { point, accuracy } = validatedGpsFix(position.coords);
      setInitialGps({ status: point ? "ready" : "unavailable", point, accuracy });
    }, error => {
      if (!active) return;
      console.warn("DELIVERY_INITIAL_GPS_UNAVAILABLE", error?.code || error);
      setInitialGps({ status: "unavailable", point: null, accuracy: null });
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    return () => { active = false; };
  }, [tenant?.id, profileLoading, addressAuthRevision]);

  useEffect(() => {
    if (profileLoading || initialGps.status === "pending" || locationSourceRef.current) return;
    const addresses = Array.isArray(profile.addresses) ? profile.addresses : [];
    // Only a pin verified within 100 m; never a stale/default other account.
    const nearest = initialGps.point
      ? matchGpsSavedAddress(addresses, initialGps.point, "current-location")
      : null;
    if (nearest) selectAddress(nearest.address);
  }, [profileLoading, profile.addresses, initialGps]);

  useEffect(() => () => { if (slipPreview) URL.revokeObjectURL(slipPreview); }, [slipPreview]);
  useEffect(() => {
    stageAliveRef.current = true;
    return () => { stageAliveRef.current = false; };
  }, []);

  useEffect(() => {
    if (favoriteIds.size === 0 && activeCategory === "__favorites__") {
      setActiveCategory("__all__");
      setPage(1);
    }
  }, [favoriteIds.size, activeCategory]);

  const businessStatus = useMemo(
    () => settingsLiveReady && !settingsLiveError
      ? getDeliveryOpeningStatus(settings, new Date(openingClock))
      : { open: false, reason: "unavailable", message: "" },
    [settings, settingsLiveReady, settingsLiveError, openingClock],
  );
  const storeAcceptingOrders = businessStatus.open === true;
  const closedReason = String(businessStatus.message || "").trim();

  const money = value => formatNumber(Number(value || 0), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + Number(item.qty || 0), 0), [cart]);
  const subtotal = useMemo(() => cart.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.price || 0), 0), [cart]);
  const zones = useMemo(() => normalizeZones(settings).filter(zone => zone.id !== "pickup"), [settings]);
  const usesLalamove = String(settings.deliveryProvider || "self").toLowerCase() === "lalamove";
  const promptPayEnabled = settings.deliveryPromptPayEnabled !== false;
  const codEnabled = settingsLiveReady && !settingsLiveError && settings.deliveryCodEnabled !== false && (!usesLalamove || settings.deliveryLalamoveCodOptIn === true);
  const stripePaymentAvailable=settingsLiveReady&&!settingsLiveError&&settings.deliveryStripeEnabled===true&&stripeAvailability;
  useEffect(()=>{
    let alive=true;setStripeAvailability(false);
    if(!tenant?.id||settings.deliveryStripeEnabled!==true)return()=>{alive=false;};
    const refresh=()=>getStripeAvailability(tenant.id).then(v=>{if(alive)setStripeAvailability(v.available);}).catch(()=>{if(alive)setStripeAvailability(false);});
    void refresh();const timer=setInterval(refresh,15000);
    return()=>{alive=false;clearInterval(timer);};
  },[tenant?.id,usesLalamove,settings.deliveryStripeEnabled]);
  const quotePaymentMethod = paymentMethod==="stripe_connect"?"promptpay":paymentMethod || "promptpay";
  const maxDistance = Number(settings.deliveryMaxDistanceKm) > 0 ? Number(settings.deliveryMaxDistanceKm) : null;

  const manualMode = !usesLalamove
    && (!Number.isFinite(Number(settings.storeLatitude)) || !Number.isFinite(Number(settings.storeLongitude)));
  const routeKey = routeRequestKey({tenantId:tenant?.id, latitude:deliveryLocation?.latitude, longitude:deliveryLocation?.longitude,
    provider:usesLalamove?"lalamove":"self", paymentMethod:quotePaymentMethod, address:deliveryAddress, manualMode, revision:routeRevision});
  const routeState = currentDeliveryRouteState(rawRouteState,routeKey,Boolean(tenant && deliveryLocation && !manualMode));
  const routeZone = routeState.route?.zone || null;
  const lalamoveZone = routeState.quote ? {
    id: "lalamove", label: "Lalamove", fee: Math.max(0, Number(routeState.quote.fee || 0) || 0),
    maxDistanceKm: maxDistance,
  } : null;
  const manualZone = zones.find(zone => zone.id === manualZoneId) || zones[0] || null;
  const selectedZone = usesLalamove ? lalamoveZone : routeZone || (manualMode ? manualZone : null);

  const freeShipping = freeShippingConfig(settings);
  const freeShippingApplied = freeShipping.enabled && freeShipping.minimumSubtotal > 0 && subtotal >= freeShipping.minimumSubtotal;
  const baseDeliveryFee = Math.max(0, Number(selectedZone?.fee || 0) || 0);
  const deliveryFee = freeShippingApplied ? 0 : baseDeliveryFee;
  const matchedDeliveryDiscount = calculateDeliveryDiscount(settings?.deliveryPromotion?.deliveryDiscount, subtotal, { freeShippingApplied });
  const deliveryDiscountAmount = matchedDeliveryDiscount.amount;
  const total = Math.round((subtotal + deliveryFee - deliveryDiscountAmount) * 100) / 100;
  const deliveryDiscountLabel = matchedDeliveryDiscount.tier
    ? `ส่วนลดค่าจัดส่งเมื่อสั่งครบ ${money(matchedDeliveryDiscount.tier.minimumSubtotal)} บาท` : "";
  const deliveryDiscountCompactLabel = matchedDeliveryDiscount.tier
    ? `ลดค่าส่งเมื่อครบ ${money(matchedDeliveryDiscount.tier.minimumSubtotal)} บาท` : "";

  const giftConfig = normalizeDeliveryFreeGift(settings);
  const giftPromotionActive = deliveryFreeGiftActive(giftConfig);
  const giftMenus = useMemo(() => {
    if (!giftPromotionActive) return [];
    const allowed = new Set(giftConfig.menuIds || []);
    return menus.filter(menu => menu.active !== false && allowed.has(String(menu.id)));
  }, [giftPromotionActive, giftConfig.menuIds?.join("|"), menus]);
  useEffect(() => {
    const available = new Set(giftMenus.map(menu => String(menu.id)));
    setFreeGiftIds(current => new Set([...current].filter(id => available.has(id)).slice(0, giftConfig.maxSelectableItems || 0)));
  }, [giftMenus.map(menu => menu.id).join("|"), giftConfig.maxSelectableItems]);

  useEffect(() => {
    if (!tenant || !deliveryLocation || manualMode) {
      setRouteState({ key: routeKey, pending: false, route: null, quote: null, error: "" });
      return undefined;
    }
    let alive = true;
    const timer = window.setTimeout(async () => {
      setRouteState({ key: routeKey, pending: true, route: null, quote: null, error: "" });
      try {
        if (usesLalamove) {
          const response = await quotePublicLalamoveDelivery({
            slug: tenant.slug || slug,
            latitude: deliveryLocation.latitude,
            longitude: deliveryLocation.longitude,
            paymentMethod: quotePaymentMethod,
            address: deliveryAddress.trim(),
          });
          if (!alive) return;
          const quote = response.data?.item || null;
          if (!quote?.quotationId || quote.fee == null || !Number.isFinite(Number(quote.fee)) || Number(quote.fee) < 0) throw new Error("LALAMOVE_QUOTATION_INVALID");
          if (quotePaymentMethod === "cod" && !quote.specialRequests?.includes("CASH_ON_DELIVERY")) throw new Error("LALAMOVE_COD_UNAVAILABLE");
          setRouteState({ key: routeKey, pending: false, route: null, quote, error: "" });
        } else {
          const response = await computeDeliveryRoute({
            slug: tenant.slug || slug,
            latitude: deliveryLocation.latitude,
            longitude: deliveryLocation.longitude,
          });
          if (!alive) return;
          const route = response.data || null;
          if (!route || !Number.isFinite(Number(route.distanceKm))) throw new Error("GOOGLE_ROUTE_INVALID");
          setRouteState({ key: routeKey, pending: false, route, quote: null, error: "" });
        }
      } catch (error) {
        console.warn("DELIVERY_REACT_ROUTE_FAILED", error);
        if (alive) setRouteState({ key: routeKey, pending: false, route: null, quote: null, error: usesLalamove ? quoteFailureDetail(error) : String(error?.message || error?.code || "GOOGLE_ROUTE_FAILED") });
      }
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [routeKey]);

  const routeDistance = Number(routeState.quote?.distanceKm ?? routeState.route?.distanceKm);
  const routeReady = manualMode
    ? Boolean(selectedZone)
    : usesLalamove
      ? Boolean(routeState.quote && Number.isFinite(routeDistance) && (!maxDistance || routeDistance <= maxDistance))
      : Boolean(routeState.route?.inRange === true && selectedZone);

  const feeConfirmed = Boolean(selectedZone && routeReady && !routeState.pending && !routeState.error);

  const promptPayQr = useMemo(() => {
    if (paymentMethod !== "promptpay" || total <= 0) return { src: "", error: "" };
    // Lock both the payable amount and the merchant receiver. Re-rendering
    // the page after a settings update must never silently change a QR the
    // customer might already have paid.
    const id = String(paymentLocked
      ? lockedTotal?.recipientId || ""
      : settings.promptPayId || "").replace(/\D/g, "");
    const paymentAmount = paymentLocked ? Number(lockedTotal?.total) : total;
    if (!id) return { src: "", payload: "", error: t("delivery.checkout.payment.promptpay_not_configured") };
    try {
      const payload = generatePromptPayPayload(id, paymentAmount);
      return { payload, src: qrDataUrl(payload, { size: 320, margin: 4 }), error: "" };
    } catch {
      return { src: "", payload: "", error: t("delivery.checkout.payment.promptpay_invalid") };
    }
  }, [paymentMethod, total, paymentLocked, lockedTotal?.total,
    lockedTotal?.recipientId, settings.promptPayId, t]);

  // Prepare real PNG bytes while the payment card is displayed. Native anchor
  // downloads retain the browser user gesture on mobile (unlike async click()).
  useEffect(() => {
    if (!promptPayQr.src) return undefined;
    let active = true;
    let url = "";
    svgQrPngBlob(promptPayQr.src).then(blob => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setPromptPayPng({ source: promptPayQr.src, url });
    }).catch(error => console.error("DELIVERY_QR_PNG_PREPARE_FAILED", error));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [promptPayQr.src]);
  const paymentQrDownloadUrl = promptPayPng.source === promptPayQr.src ? promptPayPng.url : "";

  const add = item => {
    if (paymentLocked || !storeAcceptingOrders) return;
    setCart(current => {
      const found = current.find(row => row.id === item.id);
      return found
        ? current.map(row => row.id === item.id ? { ...row, qty: row.qty + 1 } : row)
        : [...current, { ...item, qty: 1, note: "" }];
    });
    showStorefrontToast(t("shared.toast.item_added", { name: item.name }));
  };
  const increase = id => { if (!paymentLocked && storeAcceptingOrders) setCart(current => current.map(row => row.id === id ? { ...row, qty: row.qty + 1 } : row)); };
  const decrease = async item => {
    if (paymentLocked) return;
    if (item.qty > 1) {
      setCart(current => current.map(row => row.id === item.id ? { ...row, qty: row.qty - 1 } : row));
      return;
    }
    const ok = await sweetConfirm(t("delivery.checkout.confirm.remove_item", { item: item.name }), {
      title: t("delivery.checkout.confirm.remove_item_title"),
      confirmText: t("delivery.checkout.common.confirm"),
      cancelText: t("delivery.checkout.common.cancel"),
      type: "warning",
    });
    if (ok) setCart(current => current.filter(row => row.id !== item.id));
  };
  const noteItem = (id, value) => { if (!paymentLocked) setCart(current => current.map(row => row.id === id ? { ...row, note: value } : row)); };

  const toggleFavorite = async item => {
    const id = String(item.id);
    const next = new Set(favoriteIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    try {
      await saveDeliveryCustomerFavorites(tenant, [...next], customerUser);
      setFavoriteIds(next);
    } catch (error) {
      console.error("DELIVERY_FAVORITE_SAVE_FAILED", error);
      showStorefrontToast(t("delivery.checkout.menu.favorite_save_failed"), "error");
    }
  };

  const selectAddress = address => {
    const point = normalizeLocation(address);
    if (!point || !String(address?.id || "").trim()) {
      showStorefrontToast(t("delivery.checkout.address.saved_pin_required"), "error");
      return;
    }
    locationSourceRef.current = "saved-address";
    setSelectedAddressId(address.id);
    setRecipientName(address.recipientName || profile.displayName || "");
    setRecipientPhone(address.recipientPhone || profile.phone || "");
    setDeliveryAddress(address.address || "");
    setDeliveryLocation(point);
  };

  // A removed or changed saved address may not remain a checkout destination.
  useEffect(() => {
    if (profileLoading || !selectedAddressId) return;
    const saved = (profile.addresses || []).find(address => address.id === selectedAddressId);
    const point = normalizeLocation(saved);
    if (!saved || !point) {
      locationSourceRef.current = "";
      setSelectedAddressId("");
      setDeliveryAddress("");
      setDeliveryLocation(null);
    }
  }, [profileLoading, profile.addresses, selectedAddressId]);

  const persistProfile = async next => {
    const saved = await saveDeliveryCustomerProfile(tenant, next, customerUser);
    setProfile(saved);
    return saved;
  };
  const saveAddress = async () => {
    if (!addressEditor || customerBusy) return;
    const label = String(addressEditor.label || "").trim();
    const name = String(addressEditor.recipientName || "").trim();
    const address = String(addressEditor.address || "").trim();
    if (!label || !name || !address) {
      setAddressEditorError(t("delivery.checkout.address.required_fields")); return;
    }
    const addressPin = normalizeLocation(addressEditor);
    if (!addressPin) {
      setAddressEditorError(t("delivery.checkout.address.saved_pin_required")); return;
    }
    let addresses = [...(profile.addresses || [])];
    if (!addressEditor.id && addresses.length >= 5) {
      setAddressEditorError(t("delivery.checkout.address.max_five")); return;
    }
    const id = addressEditor.id || newAddressId();
    const index = addresses.findIndex(item => item.id === id);
    // Keep legacy isDefault metadata unchanged for existing addresses only.
    // New saved addresses do not need a primary flag; GPS or explicit choice
    // determines the destination, never the legacy default property.
    const row = {
      id, label, recipientName: name, recipientPhone: normalizePhone(recipientPhone),
      address, latitude: addressPin.latitude, longitude: addressPin.longitude,
      ...(index >= 0 && Object.prototype.hasOwnProperty.call(addresses[index], "isDefault")
        ? { isDefault: addresses[index].isDefault } : {}),
    };
    if (index >= 0) addresses[index] = row; else addresses.push(row);
    setAddressEditorError("");
    setCustomerBusy("address");
    try {
      await persistProfile({ ...profile, displayName: name, phone: normalizePhone(recipientPhone), addresses });
      setAddressEditor(null);
      selectAddress(row);
      showStorefrontToast(t(index >= 0 ? "delivery.checkout.address.updated" : "delivery.checkout.address.saved"));
    } catch (error) {
      console.error("DELIVERY_ADDRESS_SAVE_FAILED", error);
      setAddressEditorError(t("delivery.checkout.address.save_failed"));
    } finally { setCustomerBusy(""); }
  };
  const deleteAddress = async address => {
    const ok = await sweetConfirm(t("delivery.checkout.address.delete_prompt"), {
      title: t("delivery.checkout.address.delete_title"),
      confirmText: t("delivery.checkout.common.confirm"), cancelText: t("delivery.checkout.common.cancel"), type: "warning",
    });
    if (!ok) return;
    // Do not rewrite the remaining legacy primary flags when deleting.
    // Neither GPS matching nor manual checkout selection depends on them.
    const addresses = (profile.addresses || []).filter(row => row.id !== address.id);
    try {
      await persistProfile({ ...profile, addresses });
      if (selectedAddressId === address.id) {
        locationSourceRef.current = "";
        setSelectedAddressId("");
        setDeliveryAddress("");
        setDeliveryLocation(null);
      }
      showStorefrontToast(t("delivery.checkout.address.deleted"));
    } catch (error) {
      console.error("DELIVERY_ADDRESS_DELETE_FAILED", error);
      showStorefrontToast(t("delivery.checkout.address.save_failed"), "error");
    }
  };
  const loginGoogle = async () => {
    if (!tenant || customerBusy) return;
    setCustomerBusy("login");
    try { await loginDeliveryCustomerWithGoogle(tenant); }
    catch (error) {
      console.error("DELIVERY_GOOGLE_LOGIN_FAILED", error);
      const code = String(error?.code || error?.message || "");
      const map = {
        "auth/popup-blocked": "popup_failed_to_open",
        "auth/popup-closed-by-user": "popup_closed",
        "auth/cancelled-popup-request": "popup_closed",
      };
      const key = map[code];
      showStorefrontToast(key ? t("delivery.checkout.customer.google_errors." + key) : t("delivery.checkout.customer.google_login_failed"), "error");
    } finally { setCustomerBusy(""); }
  };
  const logoutGoogle = async () => {
    setCustomerBusy("logout");
    try {
      await logoutDeliveryCustomer();
      showStorefrontToast(t("delivery.checkout.customer.logout_done"));
    } finally { setCustomerBusy(""); }
  };

  // P3.4 Source: selecting the original slip starts the real Firebase
  // Storage transfer immediately. The upload alone never verifies a bank
  // payment, decrements a Slip2Go quota or creates an operational order.
  const chooseSlip = async file => {
    if (!file || slipUploadPhase === "uploading" || submitting ||
      !tenant || !paymentLocked) return;
    if (!isSupportedRetrySlip(file) ||
      !["image/jpeg", "image/png", "image/webp"].includes(String(file.type || ""))) {
      showStorefrontToast(file.size > 8 * 1024 * 1024
        ? t("delivery.checkout.payment.slip_too_large")
        : t("delivery.checkout.payment.slip_type_toast"), "error");
      return;
    }
    const orderId = preparePublicOrderId(tenant, "delivery");
    stagedCheckoutSlipRef.current = null;
    setSlipFile(file);
    setSlipPreview(URL.createObjectURL(file));
    setSlipUploadPercentValue(0);
    setSlipUploadPhase("uploading");
    const start = Date.now();
    let actual = 0;
    const displayTimer = window.setInterval(() => {
      if (!stageAliveRef.current) return;
      setSlipUploadPercentValue(slipUploadAnimatedPercent(actual, Date.now() - start));
    }, 80);
    try {
      const staged = await uploadPublicPaymentSlip(tenant, file, orderId, {
        onUploadProgress: event => {
          const next = slipUploadPercent(event);
          if (next !== null) actual = Math.max(actual, next);
        },
      });
      if (!staged?.path) throw Error("DELIVERY_STAGE_NOT_CONFIRMED");
      stagedCheckoutSlipRef.current = { file, orderId, path: staged.path };
      actual = 99;
      await new Promise(resolve => window.setTimeout(resolve, slipUploadDisplayHoldMs(start)));
      if (!stageAliveRef.current) return;
      setSlipUploadPercentValue(100);
      setSlipUploadPhase("finished");
    } catch (error) {
      console.warn("DELIVERY_SLIP_STAGE_FAILED", error?.code || "unknown");
      stagedCheckoutSlipRef.current = null;
      if (stageAliveRef.current) {
        setSlipUploadPhase("error");
        showStorefrontToast(t("delivery.checkout.errors.storage_retry"), "error");
      }
    } finally { window.clearInterval(displayTimer); }
  };
  const clearSlip = () => {
    if (["uploading", "uploaded"].includes(slipUploadPhase) || submitting) return;
    stagedCheckoutSlipRef.current = null;
    setSlipFile(null);
    setSlipPreview("");
    setSlipUploadPercentValue(0);
    setSlipUploadPhase("idle");
  };

  useEffect(() => {
    if (!settingsLiveReady) return;
    if ((paymentMethod === "promptpay" && promptPayEnabled)
      || (paymentMethod === "cod" && codEnabled) || (paymentMethod==="stripe_connect"&&stripePaymentAvailable)) return;
    if (!paymentMethod) return;
    setPaymentMethod("");
    setPaymentLocked(false);
    setLockedTotal(null);
    clearSlip();
  }, [settingsLiveReady, promptPayEnabled, codEnabled, stripePaymentAvailable,paymentMethod]);

  const validateRecipientDetails = (focusField = false) => {
    const missing = !recipientName.trim()
      ? { id: "recipientName", key: "recipient_name_required" }
      : !normalizePhone(recipientPhone) || !/^[+0-9\s()-]+$/.test(recipientPhone.trim())
        ? { id: "recipientPhone", key: "recipient_phone_required" }
        : !deliveryAddress.trim()
          ? { id: "", key: "delivery_details_required" }
          : null;
    if (!missing) return true;
    showAppToast(t("delivery.checkout.validation." + missing.key), "error");
    if (focusField && missing.id) {
      const input = document.getElementById(missing.id);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: "center", behavior: "instant" });
    }
    return false;
  };

  const validateBase = () => {
    if (!((paymentMethod === "promptpay" && promptPayEnabled)
      || (paymentMethod === "cod" && codEnabled) || (paymentMethod==="stripe_connect"&&stripePaymentAvailable))) {
      showStorefrontToast(t("admin.delivery_settings.payment_method_unavailable"), "error");
      return false;
    }
    if (!storeAcceptingOrders) {
      showStorefrontToast(t("delivery.opening_hours.order_unavailable"), "error");
      return false;
    }
    if (!cart.length) { showStorefrontToast(t("delivery.checkout.validation.add_items_first"), "error"); return false; }
    if (!validateRecipientDetails()) return false;
    const saved = (profile.addresses || []).find(address => address.id === selectedAddressId);
    const point = normalizeLocation(saved);
    if (addressEditor || !saved || !point || !deliveryLocation
      || deliveryLocation.latitude !== point.latitude || deliveryLocation.longitude !== point.longitude
      || deliveryAddress.trim() !== String(saved.address || "").trim()) {
      showStorefrontToast(t("delivery.checkout.address.saved_selection_required"), "error");
      return false;
    }
    if (routeState.pending) { showStorefrontToast(t("delivery.checkout.distance.calculating"), "error"); return false; }
    if (!routeReady) {
      const message = usesLalamove
        ? deliveryErrorMessage({ message: routeState.error || "LALAMOVE" }, t, settings)
        : routeState.route && routeState.route.inRange !== true && maxDistance
          ? t("delivery.checkout.distance.out_of_range", { distance: Number(routeDistance || 0).toFixed(2), max: maxDistance.toFixed(2) })
          : t("delivery.checkout.distance.fee_rule_missing");
      showStorefrontToast(message, "error"); return false;
    }
    if (giftMenus.length && freeGiftIds.size < 1) {
      showStorefrontToast(t("delivery.checkout.promotion.gift_required"), "error"); return false;
    }
    if (freeGiftIds.size > giftConfig.maxSelectableItems) {
      showStorefrontToast(t("delivery.checkout.promotion.gift_limit", { max: giftConfig.maxSelectableItems }), "error"); return false;
    }
    if (paymentMethod === "promptpay" && !String(settings.promptPayId || "").trim()) {
      showStorefrontToast(t("delivery.checkout.payment.promptpay_not_configured"), "error"); return false;
    }
    return true;
  };

  const qrAvailabilityStatus=companionQrAvailability.tenantId===tenant?.id
    ? companionQrAvailability.status : "loading";
  const companionQrEnabled=qrAvailabilityStatus==="ready"&&
    companionQrAvailability.provider===(usesLalamove?"lalamove":"self");
  const confirmedQrFlow=companionQrEnabled&&paymentMethod==="promptpay"&&!paymentLocked;
  const notificationFirstFlow=notificationAvailability?.tenantId===tenant?.id&&
    notificationAvailability?.provider===(usesLalamove?"lalamove":"self")&&
    notificationAvailability?.recipientId===String(settings.promptPayId||"").replace(/[ -]/g,"")&&
    paymentMethod==="promptpay"&&!paymentLocked&&!confirmedQrFlow&&!manualMode&&
    !giftConfig.enabled&&freeGiftIds.size===0;
  const createBeforeSlip=confirmedQrFlow||notificationFirstFlow;
  // Refresh an aging quote while the customer reviews the order. Never
  // change the quoted fee silently or reuse another address/payment method.
  const prepareCheckoutQuote = () => {
    const quote=routeState.quote;
    const key=JSON.stringify([routeKey,quote?.quotationId,baseDeliveryFee]);
    if(preparedQuoteRef.current?.key===key) return preparedQuoteRef.current;
    const request={slug:tenant.slug||slug,latitude:deliveryLocation.latitude,
      longitude:deliveryLocation.longitude,paymentMethod:quotePaymentMethod,address:deliveryAddress.trim()};
    const entry={key,promise:refreshLalamoveCheckoutQuote({quote,lockedFee:baseDeliveryFee,requestQuote:quotePublicLalamoveDelivery,request})};
    preparedQuoteRef.current=entry;
    return entry;
  };
  useEffect(()=>{
    if(!checkoutReviewOpen||!tenant||!usesLalamove||!routeReady||!routeState.quote||
       !["promptpay","cod","stripe_connect"].includes(paymentMethod))return;
    const expires=Date.parse(routeState.quote.expiresAt||"");
    const delay=Number.isFinite(expires)?Math.max(0,expires-Date.now()-90000):0;
    const timer=window.setTimeout(()=>{if(!submitBusyRef.current)prepareCheckoutQuote();},delay);
    return ()=>window.clearTimeout(timer);
  },[checkoutReviewOpen,routeKey,routeReady,routeState.quote,baseDeliveryFee,paymentMethod]);

  const submit = async () => {
    if (!tenant || submitting || submitBusyRef.current) return;
    if (!validateBase()) return;
    if (paymentMethod==="promptpay" && !confirmedQrFlow) {
      showStorefrontToast("ยังไม่สามารถยืนยันการเปิด QR ชำระเงินของร้านได้ กรุณาลองตรวจสอบอีกครั้ง", "error");
      return;
    }
    // Confirmed-QR and COD orders are checked authoritatively in the
    // creation transaction. Only the legacy pre-payment rail needs a
    // separate server check before locking or verifying a slip.
    if(paymentMethod==="promptpay" && !createBeforeSlip){
      try { await checkDeliveryStoreIsOpen(tenant); }
      catch (error) {
        showStorefrontToast(t("delivery.opening_hours.order_unavailable"), "error");
        return;
      }
    }
    if (notificationFirstFlow) {
      const confirmed=await sweetConfirm(
        "สร้างคำสั่งซื้อทดสอบโดยไม่ต้องแนบสลิป ระบบจะไม่รับเงินจริงหรือส่งเข้าครัว",
        {title:"ยืนยันคำสั่งซื้อ",confirmText:"สร้างออเดอร์",cancelText:"กลับ",type:"warning"});
      if(!confirmed)return;
    }
    if (paymentMethod === "promptpay" && !createBeforeSlip && !paymentLocked) {
      setLockedTotal({
        subtotal, deliveryFee, deliveryDiscountAmount, deliveryDiscountLabel, total,
        recipientId: String(settings.promptPayId || "").replace(/\D/g, ""),
        recipientName: String(settings.promptPayName
          || settings.promptPayAccountName || settings.shopName || "").trim(),
      });
      setPaymentLocked(true);
      showStorefrontToast(t("delivery.checkout.payment_lock.locked_done", { total: money(total) }));
      window.requestAnimationFrame(() => {
        document.getElementById("promptPaySection")?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      return;
    }
    // Source payment-receiver guard: reject changing the bank account after
    // the QR was locked; never reuse a proof for another receiver.
    if (paymentMethod === "promptpay" && paymentLocked && !createBeforeSlip
      && String(lockedTotal?.recipientId || "") !==
        String(settings.promptPayId || "").replace(/\D/g, "")) {
      showStorefrontToast("บัญชีพร้อมเพย์ของร้านมีการเปลี่ยนแปลง กรุณาติดต่อร้านก่อนชำระซ้ำ", "error");
      return;
    }
    if (paymentMethod === "promptpay" && !createBeforeSlip &&
      (!slipFile || slipUploadPhase !== "finished" ||
        stagedCheckoutSlipRef.current?.file !== slipFile ||
        !stagedCheckoutSlipRef.current?.path)) {
      showStorefrontToast(slipUploadPhase === "uploading"
        ? "กำลังอัปโหลดสลิป กรุณารอจนแสดง 100% ก่อนยืนยันคำสั่งซื้อ"
        : t("delivery.checkout.payment.slip_required_toast"), "error");
      return;
    }
    const orderId = preparePublicOrderId(tenant, paymentMethod==="stripe_connect"?"delivery-stripe":"delivery");
    if(paymentMethod==="stripe_connect"&&hasStripeCheckout(tenant.id,orderId)){
      navigate("/s/"+encodeURIComponent(tenant.slug||slug)+"/delivery/success?order="+encodeURIComponent(orderId),{replace:true});
      return;
    }
    let submittingToBackend = false;
    let handingOff = false;
    submitBusyRef.current=true;
    setSubmitting(true);
    if(confirmedQrFlow)void preloadThaiPaymentArtwork();
    try {
      // Lalamove quotations last five minutes. Refresh the authoritative
      // server quote after the customer pays, without changing the amount
      // already shown in the PromptPay QR.
      let checkoutQuote = routeState.quote;
      if (usesLalamove && ["promptpay","cod","stripe_connect"].includes(paymentMethod)) {
        const key=JSON.stringify([routeKey,checkoutQuote?.quotationId,baseDeliveryFee]);
        const prepared=preparedQuoteRef.current?.key===key?await preparedQuoteRef.current.promise:null;
        // Revalidate freshness after awaiting, not when the review opened.
        const latest=prepared?.refreshed && !lalamoveQuoteNeedsRefresh(prepared.quote)
          ? prepared : await refreshLalamoveCheckoutQuote({
          quote: checkoutQuote,
          lockedFee: baseDeliveryFee,
          requestQuote: quotePublicLalamoveDelivery,
          request: {
            slug: tenant.slug || slug,
            latitude: deliveryLocation.latitude,
            longitude: deliveryLocation.longitude,
            paymentMethod:quotePaymentMethod,
            address: deliveryAddress.trim(),
          },
        });
        checkoutQuote = latest.quote;
        if (latest.refreshed) {
          console.info("DELIVERY_LALAMOVE_QUOTE_REFRESHED");
        } else if (latest.reason !== "still_valid") {
          console.info("DELIVERY_LALAMOVE_QUOTE_REFRESH_RESULT", latest.reason);
        }
      }
      const slip = paymentMethod === "promptpay" && !createBeforeSlip
        ? (stagedCheckoutSlipRef.current || { path: "" }) : { path: "" };
      if (paymentMethod === "promptpay" && !createBeforeSlip &&
        (slip.file !== slipFile || slip.orderId !== orderId || !slip.path)) {
        throw Error("DELIVERY_SLIP_STAGE_NOT_CONFIRMED");
      }
      let slipCheckStatus = "";
      if (paymentMethod === "promptpay" && !createBeforeSlip) {
        const response = await verifyDeliveryPaymentSlip({
          tenantId: tenant.id, orderId, slipPath: slip.path, amount: total,
          deliveryFee, items: cart.map(item => ({ id: item.id, qty: item.qty })),
          deliveryProvider: usesLalamove ? "lalamove" : "self",
          latitude: deliveryLocation.latitude, longitude: deliveryLocation.longitude,
          quotationId: usesLalamove ? String(checkoutQuote?.quotationId || "") : "",
          zoneId: selectedZone.id,
        });
        const result = response?.data || {};
        slipCheckStatus = String(result.status || "");
        const slipErrors = {
          duplicate: "slip_duplicate",
          mismatch: "slip_mismatch",
          receiver_mismatch: "slip_receiver_mismatch",
          invalid: "slip_invalid",
        };
        if (slipErrors[slipCheckStatus]) {
          const reason = String(result.reason || "");
          const errorKey = reason === "slip2go_date_mismatch"
            ? "slip_date_invalid" : slipErrors[slipCheckStatus];
          showStorefrontToast(t("delivery.checkout.payment." + errorKey), "error");
          return;
        }
        if (!["matched", "manual_review"].includes(slipCheckStatus)) {
          throw new Error("DELIVERY_SLIP_CHECK_INCOMPLETE");
        }
        if (slipCheckStatus === "manual_review") {
          // A no-provider-check quota failure or an uncertain prior check
          // cannot be treated as a cashier-approved bank transfer. Stop
          // before creating an order with an unreviewable payment proof.
          const blockedReason = String(result.reason || "");
          const quotaBlocked = blockedReason === "merchant_slip_quota_exhausted";
          const uncertain = [
            "merchant_quota_outcome_uncertain", "prior_provider_check_unresolved",
            "prior_matched_proof_must_be_confirmed",
          ].includes(blockedReason);
          const noVerification = result.manualReviewEligible !== true || [
            "merchant_slip_quota_evidence_unavailable",
            "merchant_quota_pricing_unavailable",
            "merchant_quota_activation_missing",
            "slip2go_config_required", "slip2go_config_invalid",
            "provider_key_invalid", "slip2go_request_rate_limit",
            "delivery_fee_requires_cashier_review",
            "merchant_promptpay_receiver_not_supported",
          ].includes(blockedReason);
          if (quotaBlocked || uncertain || noVerification) {
            const alertKey = quotaBlocked ? "slip_merchant_quota_exhausted"
              : uncertain ? "slip_provider_outcome_uncertain"
                : "slip_provider_unavailable_no_approval";
            showStorefrontToast(t("delivery.checkout.payment." + alertKey), "error");
            return;
          }
          // The reason comes from a trusted callable. Avoid claiming the
          // service is offline when a slip is old, a quotation expired, or
          // the PENGUIN platform has no verification credentials.
          const manualReasons = {
            slip2go_config_required: "slip_manual_config",
            slip2go_config_invalid: "slip_manual_config",
            slip2go_package_expired: "slip_manual_package_expired",
            merchant_promptpay_receiver_not_supported: "slip_manual_receiver",
            slip2go_date_mismatch: "slip_manual_old",
            delivery_fee_requires_cashier_review: "slip_manual_fee",
            slip2go_quota_exhausted: "slip_manual_quota",
            slip2go_rate_limited: "slip_manual_quota",
            slip2go_fallback_vision: "slip_manual_fallback",
            slip2go_found_unverified: "slip_manual_unverified",
            slip2go_condition_request_invalid: "slip_manual_condition_request",
          };
          const reasonKey = manualReasons[String(result.reason || "")] || "slip_manual";
          showStorefrontToast(t("delivery.checkout.payment." + reasonKey),
            reasonKey === "slip_manual_old" ? "error" : "info");
        }
      }
      const paidItems = cart.map(({ id, name, price, qty, note: itemNote }) => ({
        menuId: id, name, price: Number(price || 0), qty: Number(qty || 0), note: itemNote || "", cancelled: false,
      }));
      const giftItems = [...freeGiftIds].map(id => menus.find(menu => String(menu.id) === id)).filter(Boolean).map(menu => ({
        menuId: menu.id, name: menu.name, price: 0, qty: 1, note: "", cancelled: false, isGift: true,
      }));
      const payload = {
        id: orderId, tableCode: "DELIVERY",
        recipientName: recipientName.trim(), recipientPhone: normalizePhone(recipientPhone),
        deliveryAddress: deliveryAddress.trim(),
        deliveryProvider: usesLalamove ? "lalamove" : "self",
        deliveryZone: selectedZone.id, deliveryZoneLabel: selectedZone.label,
        deliveryBaseFee: baseDeliveryFee, deliveryFee,
        deliveryFeeDiscount: Math.max(0, baseDeliveryFee - deliveryFee),
        deliveryPromotionDiscount: deliveryDiscountAmount,
        discountAmount: deliveryDiscountAmount,
        ...(matchedDeliveryDiscount.tier ? { deliveryPromotionDiscountTier: matchedDeliveryDiscount.tier } : {}),
        freeShippingApplied, deliveryFeeMode: usesLalamove ? "lalamove_quotation" : manualMode ? "manual_fallback" : "google_routes",
        freeGiftMenuIds: [...freeGiftIds],
        subtotalAmount: subtotal, totalAmount: total,
        paymentMethod, paymentStatus: paymentMethod === "promptpay" ? "pending_verification" : "unpaid",
        paymentSlipUrl: "", paymentSlipPath: slip.path || "",
        ...(confirmedQrFlow?{paymentQrMode:"confirmed_order_5m"}:{}),
        ...(notificationFirstFlow?{bankTransferReviewFlow:"notification_first",
          paymentRecipientId:notificationAvailability.recipientId}:{}),
        ...(paymentMethod === "promptpay" ? { slipCheckStatus, paymentReviewRequired: slipCheckStatus === "manual_review" } : {}),
        status: "pending", note: orderNote.trim(), items: [...paidItems, ...giftItems],
        deliveryLatitude: deliveryLocation.latitude, deliveryLongitude: deliveryLocation.longitude,
      };
      if (usesLalamove) {
        const quote = checkoutQuote || {};
        const quotedFee = Math.max(0, Number(quote.fee || baseDeliveryFee) || 0);
        payload.deliveryDistanceKm = Number(Number(routeDistance || 0).toFixed(3));
        payload.deliveryDistanceMeters = Math.max(0, Number(quote.distanceMeters || Math.round(Number(routeDistance || 0) * 1000)) || 0);
        payload.deliveryRouteProvider = "lalamove";
        payload.lalamoveQuotationId = String(quote.quotationId || "");
        payload.lalamoveQuotationExpiresAt = String(quote.expiresAt || "");
        payload.lalamoveCurrency = String(quote.currency || "THB");
        payload.lalamoveAccountMode = String(quote.accountMode || "");
        payload.lalamoveAccountEnvironment = String(quote.accountEnvironment || "");
        payload.lalamoveDispatchQuote = {
          quotationId: String(quote.quotationId || ""), expiresAt: String(quote.expiresAt || ""),
          fee: quotedFee, currency: String(quote.currency || "THB"),
          distanceKm: Number.isFinite(Number(quote.distanceKm)) ? Number(quote.distanceKm) : Number(Number(routeDistance || 0).toFixed(3)),
          distanceMeters: Math.max(0, Number(quote.distanceMeters || 0) || 0),
          priceBreakdown: quote.priceBreakdown || {},
          specialRequests: Array.isArray(quote.specialRequests) ? quote.specialRequests : [],
          stops: Array.isArray(quote.stops) ? quote.stops : [],
        };
        const special = Array.isArray(quote.specialRequests) ? quote.specialRequests : [];
        const cod = paymentMethod === "cod" && special.includes("CASH_ON_DELIVERY");
        if (paymentMethod === "cod" && !cod) throw new Error("LALAMOVE_COD_UNAVAILABLE");
        payload.lalamoveCodEnabled = cod;
        payload.lalamoveCodAmount = cod ? total : 0;
        payload.lalamoveDispatchFee = quotedFee;
        payload.lalamoveDispatchPriceDifference = 0;
        payload.lalamoveDispatchRequiresApproval = false;
        payload.lalamoveDispatchQuotedAt = new Date().toISOString();
      } else if (routeState.route) {
        payload.deliveryDistanceKm = Number(Number(routeState.route.distanceKm || 0).toFixed(3));
        payload.deliveryDistanceMeters = Number(routeState.route.distanceMeters || 0);
        payload.deliveryDurationSeconds = Number(routeState.route.durationSeconds || 0);
        payload.deliveryRouteProvider = "google_routes";
      }

      submittingToBackend = true;
      if(paymentMethod==="stripe_connect"){
        const url=await startStripeDeliveryCheckout(tenant,payload,callDeliveryCustomerStripeCheckout);
        // Only the returned test-hosted checkout is permitted. No canonical
        // order, paid state, or notification is created by this redirect.
        try{sessionStorage.removeItem("delivery_checkout_draft:"+(tenant.slug||slug));}catch{}
        window.location.replace(url);
        handingOff=true;
        return;
      }
      const created=await createPublicDeliveryOrder(tenant, payload, { menus, settings });
      if(paymentMethod === "promptpay"){
        if(!/^[a-f0-9]{64}$/.test(created?.paymentCorrectionCapability||""))
          throw Error("DELIVERY_PAYMENT_CAPABILITY_UNCONFIRMED");
        try {
          const key=confirmedQrFlow
            ? "penguin:companion-qr-cap:"+tenant.id+":"+orderId
            : "penguin:delivery:correction:v1:"+tenant.id+":"+orderId;
          sessionStorage.setItem(key,created.paymentCorrectionCapability);
        }catch{
          showStorefrontToast("ไม่สามารถบันทึกสิทธิ์แนบหลักฐานในเบราว์เซอร์ได้ กรุณาเก็บเลขบิลและติดต่อร้านหากต้องตรวจสอบอีกครั้ง","warning");
        }
      }

      // Do not rewrite saved-address coordinates as a side effect of checkout.
      // Customer address-book pins change only through explicit Save Address.

      // Replace the submitted checkout history entry so Back cannot restore a
      // locked PromptPay amount or replay a completed order from the browser cache.
      try { sessionStorage.removeItem("delivery_checkout_draft:" + (tenant.slug || slug)); } catch {}
      setCart([]);
      setFreeGiftIds(new Set());
      setPaymentLocked(false);
      setLockedTotal(null);
      clearSlip();
      // Do not release the checkout loader on success. React Router can
      // defer route rendering; clearing submitting would reveal the cart.
      rememberDeliveryCheckout({tenant,settings,orderId});
      flushSync(()=>navigate("/s/" + encodeURIComponent(tenant.slug || slug) + "/delivery/success?order=" + encodeURIComponent(orderId),
        {replace:true,state:{checkoutTenantId:tenant.id,checkoutQrMode:created.paymentQrMode||""}}));
      handingOff=true;
    } catch (error) {
      console.error("DELIVERY_REACT_SUBMIT_FAILED", error);
      const isSlipFunctionError = !submittingToBackend && String(error?.code || "").includes("functions/");
      showStorefrontToast(isSlipFunctionError
        ? t("delivery.checkout.payment.slip_service_error")
        : deliveryErrorMessage(error, t, settings), "error");
    } finally { if(!handingOff){submitBusyRef.current=false; setSubmitting(false);} }
  };

  const distanceStatus = (() => {
    if (!deliveryLocation) return "";
    if (routeState.pending) return usesLalamove ? t("delivery.checkout.distance.lalamove_loading") : t("delivery.checkout.distance.calculating");
    if (routeState.error) return usesLalamove ? deliveryErrorMessage({ message: routeState.error }, t, settings) : t("delivery.checkout.distance.route_failed");
    if (usesLalamove && routeState.quote) {
      if (maxDistance && routeDistance > maxDistance) return t("delivery.checkout.distance.out_of_range", { distance: routeDistance.toFixed(2), max: maxDistance.toFixed(2) });
      return t("delivery.checkout.distance.lalamove_ready", { distance: routeDistance.toFixed(2), fee: money(baseDeliveryFee) });
    }
    if (routeState.route) {
      return routeState.route.inRange
        ? (maxDistance ? t("delivery.checkout.distance.ready_with_limit", { distance: routeDistance.toFixed(2), max: maxDistance.toFixed(2) }) : t("delivery.checkout.distance.ready", { distance: routeDistance.toFixed(2) }))
        : (maxDistance ? t("delivery.checkout.distance.out_of_range", { distance: routeDistance.toFixed(2), max: maxDistance.toFixed(2) }) : t("delivery.checkout.distance.fee_rule_missing"));
    }
    if (manualMode) return t("delivery.checkout.distance.store_location_missing");
    return "";
  })();

  const toggleGift = id => {
    setFreeGiftIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < giftConfig.maxSelectableItems) next.add(id);
      else showStorefrontToast(t("delivery.checkout.promotion.gift_limit", { max: giftConfig.maxSelectableItems }), "error");
      return next;
    });
  };

  if (submitting || !stylesReady || loading || (tenant && !customerProfileInitialized && !loadError)
    || (tenant && !settingsLiveReady && !loadError)) return <PageReadyOverlay />;
  const shopName = String(settings.orderDeliveryShopName || settings.shopName || tenant?.name || t("shared.store.fallback_name") || "PENGUIN").trim();
  const locked = paymentMethod === "promptpay" && paymentLocked && !createBeforeSlip;

  return <>
    <PublicStorefrontHeader title={t("delivery.checkout.header.title")} badge={t("delivery.checkout.header.badge")} />
    <div id="demoBanner"></div>
    <main className="container">
      <section className="hero store-branded-hero" style={brandedHeroStyle(settings)}>
        <h1 className="hero-title"><StoreBrandMark settings={settings} /><span id="deliveryHeroStoreName">{shopName}</span></h1>
        <p>{t("delivery.checkout.hero.description")}</p>
      </section>

      {!storeAcceptingOrders ? <section className="delivery-closed-banner" id="deliveryStoreClosed"
        role="alert" aria-live="polite">
        <span className="delivery-closed-icon"><i className="bi bi-door-closed app-icon" aria-hidden="true"></i></span>
        <div className="delivery-closed-body">
          <div className="delivery-closed-heading">
            <strong>{t("delivery.opening_hours.closed_title")}</strong>
            <span className="delivery-closed-status">
              <i className="bi bi-circle-fill app-icon" aria-hidden="true"></i>
              {t("delivery.opening_hours.closed_badge")}
            </span>
          </div>
          <p className="delivery-closed-detail">{t(businessStatus.reason === "closed_day" ? "delivery.opening_hours.closed_day" :
            businessStatus.reason === "outside_hours" ? "delivery.opening_hours.outside_hours" :
            businessStatus.reason === "unavailable" ? "delivery.opening_hours.status_unavailable" :
            "delivery.opening_hours.manual_closed")}</p>
          {closedReason ? <p className="delivery-closed-reason">
            <i className="bi bi-info-circle app-icon" aria-hidden="true"></i>
            {closedReason}
          </p> : null}
          <p className="delivery-closed-footnote">
            <i className="bi bi-clock-history app-icon" aria-hidden="true"></i>
            {t("delivery.opening_hours.closed_help")}
          </p>
        </div>
      </section> : null}
      {loadError ? <section className="card empty">{loadError}</section> : (
        <div className="delivery-pos">
          {loading ? <div className="delivery-menu-column"><div className="card empty">{t("common.loading")}</div></div> : (
            <PublicMenuCatalog menus={menus} prefix="delivery.checkout.menu" activeCategory={activeCategory}
              setActiveCategory={setActiveCategory} search={search} setSearch={setSearch} page={page} setPage={setPage}
              onAdd={add} disabled={submitting || locked || !storeAcceptingOrders}
              extraCategory={favoriteIds.size > 0 ? "__favorites__" : null} extraLabel={t("delivery.checkout.menu.favorites")}
              extraFilter={item => favoriteIds.has(String(item.id))}
              favoriteIds={favoriteIds} onToggleFavorite={toggleFavorite}
              favoriteAddLabel={t("delivery.checkout.menu.favorite_add")}
              favoriteRemoveLabel={t("delivery.checkout.menu.favorite_remove")}
              searchId="searchInput" paginationId="menuPagination" />
          )}

          <div className="delivery-side-column">
            <section className="card">
              <div className="section-title"><h2><i className="bi bi-cart3 app-icon"></i><span>{t("delivery.checkout.menu.cart_title")}</span></h2><span id="cartCount" className="badge">{t("delivery.checkout.menu.cart_count", { count: cartCount })}</span></div>
              <PublicCartList items={cart} prefix="delivery.checkout.cart" onIncrease={increase} onDecrease={decrease} onNote={noteItem} emptyTextKey="delivery.checkout.menu.cart_empty" listId="cartList" />
            </section>

            <section className="card delivery-account-card" style={{ marginTop: 18 }}>
              <div className="section-title delivery-account-title-row">
                <h2><i className="bi bi-person-vcard app-icon" aria-hidden="true"></i><span>{t("delivery.checkout.customer.section_title")}</span></h2>
                {customerUser ? <button
                  type="button"
                  className="delivery-account-logout"
                  id="customerLogoutButton"
                  aria-label={t("delivery.checkout.customer.logout")}
                  title={t("delivery.checkout.customer.logout")}
                  disabled={Boolean(customerBusy)}
                  onClick={logoutGoogle}
                ><i className={customerBusy === "logout" ? "bi bi-hourglass-split app-icon" : "bi bi-box-arrow-right app-icon"} aria-hidden="true"></i></button> : null}
              </div>
              {customerUser ? <div className="delivery-account-user-row" id="customerAccount">
                {/^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(String(customerUser.photoUrl || customerUser.photoURL || ""))
                  ? <img className="delivery-account-google-avatar" src={String(customerUser.photoUrl || customerUser.photoURL)} alt="" referrerPolicy="no-referrer" width="34" height="34" />
                  : <span className="delivery-account-avatar-fallback"><i className="bi bi-person-circle" aria-hidden="true"></i></span>}
                <strong id="customerAccountName">{customerUser.displayName || t("delivery.checkout.customer.google_account")}</strong>
              </div> : <div className="delivery-google-button-slot">
                <button type="button" className="google-login-button delivery-google-login-button" id="googleLoginButton" disabled={Boolean(customerBusy)} onClick={loginGoogle}>
                  <img src="/assets/images/google-logo.svg" alt="" width="20" height="20" aria-hidden="true" />
                  <span>{t(customerBusy === "login" ? "delivery.checkout.customer.google_login_busy" : "delivery.checkout.customer.google_login")}</span>
                </button>
              </div>}
            </section>

            <section className="card" style={{ marginTop: 18 }}>
              <div className="section-title delivery-shipping-title"><h2 className="delivery-shipping-title-row"><StoreBrandMark settings={settings} className="store-hero-brand-mark-section" /><span>{t("delivery.checkout.address.section_title")}</span></h2></div>
              <div className="grid grid-2 delivery-contact-grid">
                <div className="field"><label>{t("delivery.checkout.address.recipient_name")} *</label><input className="input" id="recipientName" required maxLength={120} value={recipientName} disabled={submitting} onChange={event => setRecipientName(event.target.value)} /></div>
                <div className="field"><label>{t("delivery.checkout.address.phone")} *</label><input className="input" id="recipientPhone" type="tel" inputMode="tel" required maxLength={20} value={recipientPhone} disabled={submitting} onChange={event => setRecipientPhone(event.target.value)} /></div>
                <div id="addressLookupStatus" className="address-lookup-status" role="status">{profileLoading ? t("delivery.checkout.address.loading") : (profile.addresses || []).length ? t("delivery.checkout.address.found", { count: (profile.addresses || []).length }) : t("delivery.checkout.address.none_for_store")}</div>
              </div>

              <section id="addressBook" className="address-book">
                <div className="address-book-head">
                  <div className="address-book-heading">
                    <strong>{t("delivery.checkout.address.book_title")}</strong>
                    <div className="address-book-meta">
                      <span id="addressCount" className="address-book-count">{t("delivery.checkout.address.count", { count: savedAddresses.length })}</span>
                    </div>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" id="addAddressButton"
                    disabled={locked || submitting || savedAddresses.length >= 5 || Boolean(customerBusy)}
                    onClick={() => setAddressEditor({ id: "", label: t("delivery.checkout.address.home_label"),
                      recipientName, address: "" })}>
                    <DeliveryAddArtwork />
                    <span>{t("delivery.checkout.address.add")}</span>
                  </button>
                </div>
                {!selectedAddressId && !addressEditor && !profileLoading ? <div
                  className="delivery-address-choice-notice" role="status" id="deliveryAddressChoiceNotice">
                  <i className="bi bi-geo-alt app-icon" aria-hidden="true"></i>
                  <div>
                    <strong>{t("delivery.checkout.address.choice_required_title")}</strong>
                    <p>{t(!(profile.addresses || []).length
                      ? "delivery.checkout.address.choice_no_saved"
                      : initialGps.status === "pending"
                        ? "delivery.checkout.address.choice_locating"
                        : initialGps.status === "ready"
                          ? "delivery.checkout.address.choice_no_nearby"
                          : "delivery.checkout.address.choice_gps_unavailable")}</p>
                    <small>{t("delivery.checkout.address.choice_help")}</small>
                    <button type="button" className="btn btn-primary btn-sm"
                      disabled={locked || submitting || Boolean(customerBusy) || (profile.addresses || []).length >= 5}
                      onClick={() => setAddressEditor({ id: "", label: t("delivery.checkout.address.home_label"),
                        recipientName, address: "" })}>
                      <DeliveryAddArtwork />
                      <span>{t("delivery.checkout.address.add")}</span>
                    </button>
                  </div>
                </div> : null}
                <div id="addressList" className="address-list">
                  {savedAddresses.length ? savedAddresses.map(address => (
                    <div className={"address-card" + (selectedAddressId === address.id ? " selected" : "")} key={address.id}>
                      <label className="address-card-choice">
                        <input type="radio" name="savedDeliveryAddressReact"
                          value={address.id} checked={selectedAddressId === address.id}
                          disabled={locked || submitting} onChange={() => selectAddress(address)} />
                        <span className="address-card-content">
                          <span className="address-card-title">{address.label || t("delivery.checkout.address.fallback_label")}</span>
                          {selectedAddressId === address.id ? <span className="address-card-subtitle">
                            {t("delivery.checkout.address.selected_delivery_address")}
                          </span> : null}
                        </span>
                      </label>
                      <div className="address-card-actions">
                        <button type="button" className="address-icon-button"
                          aria-label={t("delivery.checkout.address.edit")} title={t("delivery.checkout.address.edit")}
                          disabled={Boolean(customerBusy) || locked || submitting}
                          onClick={() => setAddressEditor({ ...address })}>
                          <DeliveryEditArtwork />
                        </button>
                        <button type="button" className="address-icon-button danger"
                          aria-label={t("delivery.checkout.address.delete")} title={t("delivery.checkout.address.delete")}
                          disabled={Boolean(customerBusy) || locked || submitting}
                          onClick={() => deleteAddress(address)}>
                          <DeliveryDeleteArtwork />
                        </button>
                      </div>
                    </div>
                  )) : <div className="empty" style={{ padding: "20px 10px" }}>{t("delivery.checkout.address.none_saved")}</div>}
                </div>
                {addressEditor ? createPortal(
                  <div className="delivery-address-dialog-backdrop">
                    <section id="addressForm" className="address-form delivery-address-dialog"
                      role="dialog" aria-modal="true" aria-labelledby="deliveryAddressModalTitle">
                      <header className="delivery-address-dialog-header">
                        <div className="delivery-address-dialog-heading">
                          <span className="delivery-address-dialog-icon">
                            <i className="bi bi-geo-alt app-icon" aria-hidden="true"></i>
                          </span>
                          <div>
                            <h2 id="deliveryAddressModalTitle">{t(addressEditor.id
                              ? "delivery.checkout.address.edit" : "delivery.checkout.address.add")}</h2>
                            <p>{t("delivery.checkout.address.saved_pin_help")}</p>
                          </div>
                        </div>
                        <button type="button" className="delivery-address-dialog-close"
                          aria-label={t("delivery.checkout.address.cancel")}
                          disabled={customerBusy === "address"} onClick={() => setAddressEditor(null)}>
                          <i className="bi bi-x-lg app-icon" aria-hidden="true"></i>
                        </button>
                      </header>
                      <div className="delivery-address-dialog-body">
                        <div className="grid grid-2 delivery-address-edit-fields">
                          <div className="field"><label htmlFor="addressLabel">{t("delivery.checkout.address.label")} *</label>
                            <input className="input" id="addressLabel" maxLength={50} value={addressEditor.label || ""}
                              onChange={event => setAddressEditor(current => ({ ...current, label: event.target.value }))} /></div>
                          <div className="field"><label htmlFor="addressRecipient">{t("delivery.checkout.address.recipient")} *</label>
                            <input className="input" id="addressRecipient" maxLength={120} value={addressEditor.recipientName || ""}
                              onChange={event => setAddressEditor(current => ({ ...current, recipientName: event.target.value }))} /></div>
                        </div>
                        <div className="field delivery-address-details-field">
                          <label htmlFor="addressText">{t("delivery.checkout.address.details")} *</label>
                          <textarea className="input" id="addressText" maxLength={500} rows={3}
                            value={addressEditor.address || ""}
                            onChange={event => setAddressEditor(current => ({ ...current, address: event.target.value }))} />
                        </div>
                        {tenant ? <div className="delivery-saved-pin-editor">
                          <DeliveryLocationPicker slug={tenant.slug || slug} value={normalizeLocation(addressEditor)}
                            idPrefix="savedAddress" t={t} language={locale} disabled={customerBusy === "address"}
                            onChange={point => setAddressEditor(current => current ? { ...current, ...point } : current)} />
                        </div> : null}
                      </div>
                      {addressEditorError ? <div className="delivery-address-inline-error" role="alert">
                        <i className="bi bi-exclamation-circle app-icon" aria-hidden="true"></i>
                        <span>{addressEditorError}</span>
                      </div> : null}
                      <footer className="address-form-actions delivery-address-dialog-actions">
                        <button type="button" className="btn" id="cancelAddressButton"
                          disabled={customerBusy === "address"} onClick={() => setAddressEditor(null)}>
                          <i className="bi bi-x-lg app-icon" aria-hidden="true"></i>
                          <span>{t("delivery.checkout.address.cancel")}</span>
                        </button>
                        <button type="button" className="btn btn-primary" id="saveAddressButton"
                          disabled={locked || submitting || Boolean(customerBusy)} onClick={saveAddress}>
                          <i className="bi bi-floppy app-icon" aria-hidden="true"></i>
                          <span>{t("delivery.checkout.address.save")}</span>
                        </button>
                      </footer>
                    </section>
                  </div>, document.body
                ) : null}
              </section>

              <div className="field" style={{ marginTop: 12 }}><label>{t("delivery.checkout.address.delivery_address")} *</label><textarea className="input" id="deliveryAddress" required maxLength={500}
                value={deliveryAddress} readOnly placeholder={t("delivery.checkout.address.choice_required_title")} /></div>
              {tenant && selectedAddressId && deliveryLocation ? <DeliveryLocationPicker
                slug={tenant.slug || slug} value={deliveryLocation} t={t} language={locale}
                disabled showCurrentLocation={false} /> : null}
              {distanceStatus ? <div id="deliveryDistanceStatus" className={"delivery-distance-status" + (routeReady ? " is-ready" : routeState.error || (routeState.route && !routeState.route.inRange) ? " is-error" : "")}><span>{distanceStatus}</span>{routeState.error && !routeState.pending && !locked && !submitting ? <button type="button" className="btn btn-sm" onClick={() => setRouteRevision(value => value+1)}><i className="bi bi-arrow-clockwise app-icon" aria-hidden="true"/><span>{t("kitchen.loading.retry")}</span></button> : null}</div> : null}

              <div className="field" style={{ marginTop: 12 }}>
                <label>{t("delivery.checkout.address.delivery_zone")} *</label>
                <select
                  className="input"
                  id="deliveryZone"
                  required
                  value={usesLalamove ? (lalamoveZone?.id || "") : (manualMode ? manualZoneId : (selectedZone?.id || ""))}
                  disabled={locked || submitting || !manualMode}
                  onChange={event => { if (manualMode) setManualZoneId(event.target.value); }}
                >
                  {usesLalamove
                    ? <option value="lalamove">{lalamoveZone ? `${lalamoveZone.label} • ${money(lalamoveZone.fee)} ${t("delivery.checkout.units.baht")}` : "Lalamove"}</option>
                    : zones.map(zone => <option key={zone.id} value={zone.id}>{zone.label} • {money(zone.fee)} {t("delivery.checkout.units.baht")}</option>)}
                </select>
              </div>

              {giftMenus.length ? <section id="deliveryFreeGiftSection" className="delivery-free-gift-section">
                <div className="delivery-free-gift-head"><div><h3><i className="bi bi-gift app-icon"></i><span>{t("delivery.checkout.promotion.gift_title")}</span></h3><div id="deliveryFreeGiftPeriod" className="menu-category">{giftConfig.validFrom && giftConfig.validUntil ? t("delivery.checkout.promotion.gift_period_range", { from: prettyDate(giftConfig.validFrom), until: prettyDate(giftConfig.validUntil) }) : giftConfig.validUntil ? t("delivery.checkout.promotion.gift_period", { date: prettyDate(giftConfig.validUntil) }) : ""}</div></div><span id="deliveryFreeGiftCounter" className="badge">{freeGiftIds.size} / {giftConfig.maxSelectableItems}</span></div>
                <div id="deliveryFreeGiftList" className="delivery-free-gift-list">{giftMenus.map(menu => {
                  const checked = freeGiftIds.has(String(menu.id));
                  const disabled = locked || (!checked && freeGiftIds.size >= giftConfig.maxSelectableItems);
                  return <label className={"delivery-free-gift-item" + (checked ? " is-selected" : "") + (disabled && !checked ? " is-limit-reached" : "")} key={menu.id}><input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggleGift(String(menu.id))}/><span className="delivery-free-gift-item-content"><strong>{menu.name}</strong><small>{menu.category || t("delivery.checkout.menu.other")}</small></span></label>;
                })}</div>
                <div id="deliveryFreeGiftStatus" className={"delivery-free-gift-status" + (!freeGiftIds.size ? " is-required" : "")}>{freeGiftIds.size ? t("delivery.checkout.promotion.gift_selection", { selected: freeGiftIds.size, max: giftConfig.maxSelectableItems }) : t("delivery.checkout.promotion.gift_required")}</div>
              </section> : null}

              <div className="card delivery-checkout-price-summary" style={{ marginTop: 12, boxShadow: "none", background: "#f8fbf9" }}>
                <div className="receipt-row"><span>{t("delivery.checkout.summary.food_subtotal")}</span><strong><span id="deliverySubtotal">{money(subtotal)}</span> {t("delivery.checkout.units.baht")}</strong></div>
                <div className="receipt-row"><span>{t("delivery.checkout.summary.delivery_fee")}</span><strong><span id="deliveryFeeDisplay">{feeConfirmed ? money(deliveryFee) : "—"}</span>{feeConfirmed ? " "+t("delivery.checkout.units.baht") : ""}</strong></div>
                <div className="receipt-row delivery-before-discount-total" id="deliveryBeforeDiscountTotalRow"><span>ยอดรวมก่อนส่วนลด</span><strong><span id="deliveryBeforeDiscountTotal">{feeConfirmed ? money(Math.round((subtotal + deliveryFee) * 100) / 100) : "—"}</span>{feeConfirmed ? " "+t("delivery.checkout.units.baht") : ""}</strong></div>
                {feeConfirmed && deliveryDiscountAmount > 0 ? <div className="receipt-row delivery-promotion-discount-row" id="deliveryPromotionDiscountRow">
                  <span className="delivery-discount-label"><span className="delivery-discount-label-full">{deliveryDiscountLabel}</span><span className="delivery-discount-label-compact">{deliveryDiscountCompactLabel}</span></span><strong>−{money(deliveryDiscountAmount)} {t("delivery.checkout.units.baht")}</strong>
                </div> : null}
                {freeShipping.enabled && subtotal > 0 ? <div id="deliveryFreeShippingStatus" className={"delivery-free-shipping-status" + (!freeShippingApplied ? " is-progress" : "")}>{freeShippingApplied ? t("delivery.checkout.promotion.free_shipping_applied", { minimum: money(freeShipping.minimumSubtotal) }) : t("delivery.checkout.promotion.free_shipping_progress", { remaining: money(Math.max(0, freeShipping.minimumSubtotal - subtotal)) })}</div> : null}
              </div>
              <div className="field" style={{ marginTop: 12 }}><label>{t("delivery.checkout.summary.order_note")}</label><textarea className="input" id="orderNote" maxLength={300} value={orderNote} disabled={submitting} onChange={event => setOrderNote(event.target.value)} /></div>

              {paymentMethod === "promptpay" && paymentLocked && !createBeforeSlip ? <div id="promptPaySection" className="card" style={{ marginTop: 12, textAlign: "center" }}>
                <h3 style={{ marginTop: 0 }}><i className="bi bi-qr-code app-icon"></i><span>{t("delivery.checkout.payment.promptpay_title")}</span></h3>
                {!paymentLocked && !promptPayQr.src ? <div id="promptPayPlaceholder" className="empty" style={{ padding: "24px 12px" }}>{promptPayQr.error || t("delivery.checkout.payment.add_items_for_qr")}</div> : null}
                {paymentLocked && promptPayQr.payload
                  ? <ThaiPaymentQR payload={promptPayQr.payload}
                      imageId="promptPayQr" amountId="promptPayAmount"
                      recipientId="promptPayName"
                      amount={money(Number(lockedTotal?.total ?? total)) + " " + t("delivery.checkout.units.baht")}
                      recipient={lockedTotal?.recipientName}
                      title={t("delivery.checkout.payment.promptpay_title")}
                      alt={t("delivery.checkout.payment.qr_alt")} />
                  : null}
                {paymentLocked && promptPayQr.error ? <div className="empty">{promptPayQr.error}</div> : null}

                <div id="paymentLockPanel" className="payment-lock-panel">
                  {!paymentLocked ? <div className="payment-lock-state" id="paymentLockState"><strong>{t("delivery.checkout.payment_lock.unlocked_title")}</strong><span>{t("delivery.checkout.payment_lock.unlocked_help")}</span></div> : <div className="payment-lock-summary" id="paymentLockSummary">
                    <div><span>{t("delivery.checkout.summary.food_subtotal")}</span><strong id="lockedSubtotal">{money(lockedTotal?.subtotal ?? subtotal)}</strong></div>
                    <div><span>{t("delivery.checkout.summary.delivery_fee")}</span><strong id="lockedDeliveryFee">{money(lockedTotal?.deliveryFee ?? deliveryFee)}</strong></div>
                    <div id="lockedDeliveryBeforeDiscountTotal"><span>ยอดรวมก่อนส่วนลด</span><strong>{money(Math.round(((lockedTotal?.subtotal ?? subtotal) + (lockedTotal?.deliveryFee ?? deliveryFee)) * 100) / 100)}</strong></div>
                    {(lockedTotal?.deliveryDiscountAmount ?? deliveryDiscountAmount) > 0 ? <div id="lockedDeliveryPromotionDiscount" className="delivery-promotion-discount-row">
                      <span className="delivery-discount-label"><span className="delivery-discount-label-full">{lockedTotal?.deliveryDiscountLabel || deliveryDiscountLabel}</span><span className="delivery-discount-label-compact">{deliveryDiscountCompactLabel}</span></span><strong>−{money(lockedTotal?.deliveryDiscountAmount ?? deliveryDiscountAmount)} {t("delivery.checkout.units.baht")}</strong>
                    </div> : null}
                    <div className="payment-lock-total"><span>{t("delivery.checkout.payment_lock.locked_total")}</span><strong id="lockedTotal">{money(lockedTotal?.total ?? total)}</strong></div>
                  </div>}
                  <div className="payment-lock-actions">
                    {paymentLocked && promptPayQr.src ? paymentQrDownloadUrl
                      ? <a className="btn btn-dark" id="downloadPaymentQr" href={paymentQrDownloadUrl} download={"promptpay-" + (tenant?.slug || "penguin") + ".png"}><i className="bi bi-download app-icon"></i><span>{t("delivery.checkout.payment_lock.download_short")}</span></a>
                      : <button className="btn btn-dark" id="downloadPaymentQr" type="button" disabled><i className="bi bi-download app-icon"></i><span>{t("delivery.checkout.payment_lock.download_short")}</span></button> : null}
                    {paymentLocked ? <button className="btn" id="editLockedOrder" type="button"
                      disabled={slipUploadPhase === "uploading"} onClick={() => {
                        setPaymentLocked(false); setLockedTotal(null); clearSlip();
                      }}><i className="bi bi-pencil app-icon"></i><span>{t("delivery.checkout.payment_lock.edit_short")}</span></button> : null}
                  </div>
                </div>
                {paymentLocked ? <>
                  <div className="payment-slip-wrap" id="paymentSlipWrap" style={{ marginTop: 14, textAlign: "left" }}>
                    <label style={{ fontSize: 13, fontWeight: 700, color: "var(--muted)" }}>{t("delivery.checkout.payment.slip_label")} *</label>
                    <div className={"payment-slip-dropzone" + (slipFile ? " has-file" : "")}
                      id="paymentSlipDropzone" onDragOver={event => {
                        if (!slipFile && slipUploadPhase !== "uploading") event.preventDefault();
                      }} onDrop={event => {
                        event.preventDefault();
                        if (!slipFile && slipUploadPhase !== "uploading") void chooseSlip(event.dataTransfer.files?.[0] || null);
                      }}>
                      <input id="paymentSlip" type="file" accept="image/jpeg,image/png,image/webp"
                        disabled={Boolean(slipFile) || submitting || slipUploadPhase === "uploading"}
                        onChange={event => { void chooseSlip(event.target.files?.[0] || null); event.target.value = ""; }} />
                      {!slipFile ? <div className="payment-slip-content" id="paymentSlipContent"><div className="payment-slip-icon">+</div><div className="payment-slip-title">{t("delivery.checkout.payment.slip_drop_title")}</div><div className="payment-slip-help">{t("delivery.checkout.payment.slip_help")}</div></div> : <div className="payment-slip-preview" id="paymentSlipPreviewWrap"><img id="paymentSlipPreview" src={slipPreview} alt={t("delivery.checkout.payment.slip_preview_alt")} /><div className="payment-slip-meta"><span id="paymentSlipFileName">{slipFile.name}</span><span id="paymentSlipFileSize">{(slipFile.size / 1024 / 1024).toFixed(2)} MB</span></div></div>}
                    </div>
                    <div className="payment-slip-error" id="paymentSlipError" hidden></div>
                    {slipFile && slipUploadPhase === "finished" ? <button
                      type="button" className="btn btn-sm payment-slip-remove-icon" id="removePaymentSlip"
                      aria-label={t("delivery.checkout.payment.remove_slip")}
                      title={t("delivery.checkout.payment.remove_slip")}
                      disabled={submitting} onClick={clearSlip}>
                      <i className="bi bi-x-lg app-icon" aria-hidden="true" /></button> : null}
                  </div>
                  {slipFile && <div className="customer-retry-upload-progress" id="checkoutSlipUploadProgress">
                    {slipUploadPhase !== "finished" ? <div className="customer-retry-upload-progress-header">
                      {slipUploadPhase === "uploading" ? "กำลังอัปโหลดไฟล์" :
                        slipUploadPhase === "error" ? "อัปโหลดไม่สำเร็จ กรุณาเลือกไฟล์ใหม่" : "กำลังเตรียมสลิป"}
                    </div> : null}
                    <div className="customer-retry-upload-track" role="progressbar"
                      aria-label="ความคืบหน้าอัปโหลดสลิป" aria-valuemin={0} aria-valuemax={100}
                      aria-valuenow={slipUploadPercentValue}>
                      <div className={"customer-retry-upload-fill progress-bar-striped" + (slipUploadPercentValue >= 100 ? " full" : "")}
                        style={{width:slipUploadPercentValue+"%"}} />
                      <span className={"customer-retry-upload-progress-text" + (slipUploadPercentValue === 0 ? " is-zero" : "")}>{slipUploadPercentValue}%</span>
                    </div>
                    <small>{slipUploadPhase === "finished"
                      ? "อัปโหลดครบ 100% ไม่ได้หมายความว่ารับชำระเงินแล้ว"
                      : "เปอร์เซ็นต์แสดงความคืบหน้าในการส่งไฟล์จริง"}</small>
                  </div>}
                  {slipUploadPhase === "error" && <button type="button" className="btn btn-sm"
                    id="checkoutSlipRetry" onClick={clearSlip} disabled={submitting}>
                    เลือกสลิปใหม่</button>}
                  <small className="menu-category delivery-payment-slip-review-note" id="paymentSlipReviewNote">{t("delivery.checkout.payment.review_note")}</small></> : null}
              </div> : null}
            </section>
          </div>
        </div>
      )}
    </main>

    <DeliveryCheckoutReviewDialog
      open={checkoutReviewOpen} onClose={() => setCheckoutReviewOpen(false)}
      onConfirm={() => {
        if (submitting || !tenant || (paymentMethod === "promptpay" && !companionQrEnabled) || !validateBase()) return;
        setCheckoutReviewOpen(false);
        void submit();
      }}
      busy={submitting} uploadPending={slipUploadPhase === "uploading"}
      cart={cart} subtotal={subtotal} fee={deliveryFee}
      discount={deliveryDiscountAmount} discountLabel={deliveryDiscountLabel}
      total={total}
      money={money} paymentMethod={paymentMethod}
      paymentEnabled={promptPayEnabled} stripeEnabled={stripePaymentAvailable} codEnabled={codEnabled} usesLalamove={usesLalamove}
      routePending={routeState.pending} routeError={routeState.error} onRetryRoute={()=>setRouteRevision(value=>value+1)}
      paymentLocked={paymentLocked}
      onPaymentMethodChange={method => {
        if (submitting || paymentLocked || !((method === "promptpay" && promptPayEnabled) || (method === "cod" && codEnabled) || (method==="stripe_connect"&&stripePaymentAvailable))) return;
        setPaymentMethod(method); setPaymentLocked(false); setLockedTotal(null); clearSlip();
      }}
      routeReady={routeReady && !routeState.pending} storeReady={storeAcceptingOrders}
      qrReady={companionQrEnabled}
      qrStatus={qrAvailabilityStatus==="ready"&&!companionQrEnabled?"unavailable":qrAvailabilityStatus}
      onRetryQr={()=>setCompanionQrRevision(v=>v+1)}
    />
    <div className="cart-bar">
      <div><small>{t("delivery.checkout.summary.total_with_delivery")}</small><div style={{ fontSize: 20, fontWeight: 800 }}><span id="cartTotal">{feeConfirmed ? money(total) : "—"}</span>{feeConfirmed ? " "+t("delivery.checkout.units.baht") : ""}</div></div>
      <button className="btn btn-primary" id="submitOrder" type="button" disabled={!tenant || !cart.length || submitting || !storeAcceptingOrders ||
        slipUploadPhase === "uploading" || !selectedAddressId || !deliveryLocation || !feeConfirmed ||
        Boolean(addressEditor)} onClick={() => {
          if (submitting || !tenant || !validateRecipientDetails(true)) return;
          if (!paymentLocked) setPaymentMethod("");
          setCheckoutReviewOpen(true);
        }}>
        <i className={"bi bi-" + (submitting ? "hourglass-split" : "credit-card") + " app-icon"}></i>
        <span>{submitting ? t("delivery.checkout.submit.sending") :
          t("delivery.checkout.summary.review_and_pay")}</span>
      </button>
    </div>
    <PublicStorefrontFooter />
  </>;
}
