import {hasStripeCheckout,readStripeCheckout,clearStripeAttempt} from "@/data/stripeConnectDeliveryCheckout";
import { CompanionConfirmedQr, startInitialCompanionQrRead } from "@/components/CompanionConfirmedQr";
import { readDeliveryCheckout } from "@/utils/deliveryCheckoutHandoff.mjs";
import { preloadThaiPaymentArtwork } from "@/components/ThaiPaymentQR";
import { DeliveryPaymentCorrection } from "@/components/DeliveryPaymentCorrection";
import { ReceiptOriginalItemRow, RevisedOrderNet, OrderCancellationWatermark } from "@/components/OrderRevisionDisplay";
import { deliveryReceiptTotals } from "@/utils/deliveryReceiptTotal.mjs";
import { chooseTrackingLabelAngle, trackingLabelDimensions } from "@/utils/trackingLabelLayout.mjs";
import { sweetAlert } from "@/components/sweetDialog";
import "@/ui/react-port-delivery-success.css";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PageReadyOverlay } from "@/components/PageReadyOverlay";
import { Link, useLocation, useParams } from "react-router-dom";
import { getPublicOrder, getPublicStoreSettings, resolvePublicTenant, watchPublicOrder } from "@/data/publicStorefrontData";
import { PublicStorefrontFooter, PublicStorefrontHeader, showStorefrontToast } from "@/components/PublicStorefront";
import { useI18n } from "@/i18n/I18nProvider";
import { useParityPage } from "@/hooks/useParityPage";
import { qrDataUrl } from "@/utils/localQr";
import { deliveryReceiptPaymentLabel, deliveryReceiptZoneLabel, deliveryReceiptItemLabel } from "@/utils/deliveryReceiptPresentation";
import { deliverySuccessCustomerState } from "@/utils/deliverySuccessCustomerState";

function valueMs(value) {
  if (!value) return 0;
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (Number.isFinite(value?.seconds)) return Number(value.seconds) * 1000;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDeliveryTime(value) {
  const ms = valueMs(value);
  if (!ms) return "-";
  return new Intl.DateTimeFormat("en-GB-u-ca-gregory", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms)).replace(",", "");
}

function activeItems(order) {
  return (order?.items || []).filter(item => !item?.cancelled);
}

function trackingState(order = {}) {
  const local = String(order.status || "pending").toLowerCase();
  const lala = String(order.lalamoveOrderStatus || "").toUpperCase();

  if (local === "cancelled") {
    return { key: "canceled", progress: 0, terminal: true };
  }
  if (["CANCELED", "CANCELLED", "REJECTED", "EXPIRED"].includes(lala)) {
    return { key: "dispatch_retry", progress: 3, terminal: false };
  }
  if (lala === "COMPLETED") return { key: "completed", progress: 5, terminal: true };
  if (lala === "PICKED_UP") return { key: "picked_up", progress: 4, terminal: false };
  if (lala === "ON_GOING") return { key: "on_going", progress: 3, terminal: false };
  if (lala === "ASSIGNING_DRIVER") return { key: "assigning_driver", progress: 3, terminal: false };

  const map = {
    pending: ["pending", 0],
    accepted: ["accepted", 1],
    cooking: ["cooking", 2],
    ready: ["ready", 3],
    served: ["served", 4],
    paid: ["paid", 5],
  };
  const state = map[local] || ["unknown", 0];
  return { key: state[0], progress: state[1], terminal: local === "paid" };
}

function loadHtml2Canvas() {
  if (window.html2canvas) return Promise.resolve(window.html2canvas);
  const existing = document.querySelector('script[data-delivery-html2canvas]');
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener("load", () => resolve(window.html2canvas), { once: true });
      existing.addEventListener("error", reject, { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js";
    script.async = true;
    script.dataset.deliveryHtml2canvas = "true";
    script.addEventListener("load", () => resolve(window.html2canvas), { once: true });
    script.addEventListener("error", reject, { once: true });
    document.head.appendChild(script);
  });
}

async function receiptBlob(node) {
  const html2canvas = await loadHtml2Canvas();
  if (!html2canvas) throw new Error("HTML2CANVAS_UNAVAILABLE");
  if (document.fonts?.ready) await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const canvas = await html2canvas(node, {
    scale: Math.min(3, Math.max(2, window.devicePixelRatio || 1)),
    backgroundColor: "#ffffff",
    useCORS: true,
    allowTaint: false,
    logging: false,
  });
  return await new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("RECEIPT_IMAGE_FAILED")), "image/png", 1);
  });
}

export function DeliverySuccessPage() {
  const { slug = "" } = useParams();
  const {search, state: navigationState}=useLocation();
  const checkoutTenantId=navigationState?.checkoutTenantId;
  const checkoutQrMode=navigationState?.checkoutQrMode;
  const { t, formatNumber } = useI18n();
  const stylesReady = useParityPage({
    title: t("delivery.success.meta_title"),
    bodyClass: "order-delivery-workspace od-receipt-page delivery-success-page",
    styles: [
      "app.css",
      "receipt-layout.css",
      "payment-slip.css",
      "icons.css",
      "order-delivery-workspace-theme.css",
      "delivery-success-tracking.css",
      "delivery-success-customer-actions.css",
    ],
  });

  const params = useMemo(() => new URLSearchParams(search), [search]);
  const orderId = String(params.get("order") || "").trim();
  const [tenant, setTenant] = useState(null);
  const [settings, setSettings] = useState({});
  const [order, setOrder] = useState(null);
  const [stripeResumeUrl,setStripeResumeUrl]=useState("");
  const [errorText, setErrorText] = useState("");
  const [loading, setLoading] = useState(true);
  const [qrClockMs, setQrClockMs] = useState(() => Date.now());
  const [qrReviewState, setQrReviewState] = useState(null);
  const [qrInitialReady, setQrInitialReady] = useState(null);
  const initialQrReadRef=useRef(null);
  const [qrNoticeState, setQrNoticeState] = useState(null);
  const [qrTransitionDone, setQrTransitionDone] = useState("");
  const qrPresentedRef = useRef("");
  const qrProgressStartedRef = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const timelineRef = useRef(null);
  const [trackingLabelLayout, setTrackingLabelLayout] = useState({ angle: 90, dotTop: 165, height: 193 });
  const orderSuccessShownRef = useRef("");
  const pendingOrderSeenRef = useRef("");
  const receiptRef = useRef(null);

  useEffect(() => {
    let alive = true;
    let stop = null;
    let stripeTimer=null;
    let stripePolling=false;

    (async () => {
      setLoading(true);
      setQrInitialReady(null);
      setQrNoticeState(null);
      setQrTransitionDone("");
      qrPresentedRef.current="";
      qrProgressStartedRef.current=null;
      setErrorText("");
      try {
        if (!slug) throw new Error(t("delivery.checkout.errors.tenant_not_ready"));
        if (!orderId) throw new Error(t("delivery.success.errors.missing_order_number"));

        const handoff=readDeliveryCheckout({slug,tenantId:checkoutTenantId,orderId});
        const nextTenant=handoff?.tenant||await resolvePublicTenant(slug);
        // The callable already validated this tenant at order creation. Reuse
        // only its in-memory display context, never payment authorization.
        if(handoff&&checkoutQrMode==="confirmed_order_5m"){
          if(initialQrReadRef.current?.tenantId!==nextTenant.id||initialQrReadRef.current?.orderId!==orderId)
            initialQrReadRef.current=startInitialCompanionQrRead(nextTenant.id,orderId);
          void preloadThaiPaymentArtwork();
        }
        const settingsRead=getPublicStoreSettings(nextTenant);
        if(handoff)void settingsRead.catch(()=>{});
        const [nextSettings, savedOrder] = await Promise.all([
          handoff?Promise.resolve(handoff.settings||{}):settingsRead,
          getPublicOrder(nextTenant, orderId),
        ]);
        const privateStripe=!savedOrder&&hasStripeCheckout(nextTenant.id,orderId);
        const stripeStatus=privateStripe?await readStripeCheckout(nextTenant.id,orderId):null;
        const initial=savedOrder||stripeStatus?.order;
        if (!initial) throw new Error(t("delivery.success.errors.order_not_found"));
        if(alive)setStripeResumeUrl(stripeStatus?.checkoutUrl||"");
        if(initial?.paymentQrMode==="confirmed_order_5m"&&initial.paymentStatus==="pending_verification"&&
           initial.status==="pending"&&!initial.paymentSlipPath&&!initial.companionKitchenRelease){
          if(initialQrReadRef.current?.tenantId!==nextTenant.id||initialQrReadRef.current?.orderId!==orderId)
            initialQrReadRef.current=startInitialCompanionQrRead(nextTenant.id,orderId);
          void preloadThaiPaymentArtwork();
        }
        if (!alive) return;

        setTenant(nextTenant);
        setSettings(nextSettings || {});
        if(handoff)void settingsRead.then(latest=>{if(alive)setSettings(latest||{});}).catch(()=>{});
        setOrder(initial);
        if(initial.paymentMethod==="stripe_connect"&&(initial.paymentStatus==="paid"||initial.status==="cancelled"))clearStripeAttempt(nextTenant,orderId);
        stop = watchPublicOrder(nextTenant, orderId, next => {
          if (alive && next){setOrder(next);setStripeResumeUrl("");if(next.paymentMethod==="stripe_connect"&&next.paymentStatus==="paid")clearStripeAttempt(nextTenant,orderId);if(stripeTimer)clearInterval(stripeTimer);}
        });
        if(privateStripe){
          stripeTimer=setInterval(async()=>{
            if(!alive||stripePolling)return;
            stripePolling=true;
            try{
              const fresh=await readStripeCheckout(nextTenant.id,orderId);
              if(!alive)return;
              if(fresh?.paid){const paid=await getPublicOrder(nextTenant,orderId);if(alive&&paid){setOrder(paid);setStripeResumeUrl("");clearStripeAttempt(nextTenant,orderId);clearInterval(stripeTimer);}}
              else if(fresh?.order){setOrder(current=>current?.paymentStatus==="paid"?current:fresh.order);setStripeResumeUrl(fresh.checkoutUrl||"");if(fresh.order.status==="cancelled"){clearStripeAttempt(nextTenant,orderId);clearInterval(stripeTimer);}}
            }catch{}finally{stripePolling=false;}
          },5000);
        }

        try {
          sessionStorage.removeItem("delivery_checkout_draft:" + slug);
        } catch {}
      } catch (error) {
        console.error("DELIVERY_SUCCESS_REACT_LOAD_FAILED", error);
        if (alive) setErrorText(error?.message || t("delivery.success.errors.order_not_found"));
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
      stop?.();
      if(stripeTimer)clearInterval(stripeTimer);
    };
  }, [slug, orderId, t, checkoutTenantId, checkoutQrMode]);

  useEffect(() => {
    if (order?.paymentQrMode !== "confirmed_order_5m" ||
        order?.paymentStatus !== "pending_verification") return undefined;
    const timer = window.setInterval(() => setQrClockMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [order?.paymentQrMode, order?.paymentStatus]);

  const money = value => formatNumber(Number(value || 0), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const items = activeItems(order);
  const fee = order?.status === "cancelled" ? 0 : Math.max(0, Number(order?.deliveryFee || 0) || 0);
  const total = order?.status === "cancelled" ? 0 : Number(order?.totalAmount || 0);
  const subtotal = Number.isFinite(Number(order?.subtotalAmount))
    ? Number(order.subtotalAmount)
    : Math.max(0, total - fee);
  const verifyUrl = tenant && order
    ? location.origin + "/verify/?tenant=" + encodeURIComponent(tenant.slug || slug) + "&order=" + encodeURIComponent(order.id || orderId)
    : "";
  const verifyQr = verifyUrl ? qrDataUrl(verifyUrl, { size: 120, margin: 4 }) : "";
  const shopName = String(settings?.shopName || t("delivery.success.receipt.shop_fallback")).trim();

  // Receipt copy is informational: the saved order remains pending_verification
  // until the server verifies payment or the authorized cashier approves it.
  const paymentText = deliveryReceiptPaymentLabel(order, t);
  const deliveryZoneText = deliveryReceiptZoneLabel(order, t);

  // The badge is environment-only: it never authorizes or discovers money.
  // Set VITE_SHOW_PAYMENT_SANDBOX_BADGE=false for a future live Stripe release.
  const showStripeSandboxBadge = import.meta.env.VITE_SHOW_PAYMENT_SANDBOX_BADGE !== "false";
  const successView = deliverySuccessCustomerState(order, {
    sandboxBadge: showStripeSandboxBadge,
  });
  const orderAgainHref = slug ? "/s/" + encodeURIComponent(slug) + "/delivery" : "/";
  const scanQRPending = order?.paymentQrMode === "confirmed_order_5m" &&
    order?.paymentMethod === "promptpay" &&
    order?.paymentStatus === "pending_verification" &&
    order?.status !== "cancelled" &&
    !order?.paymentSlipPath &&
    order?.companionKitchenRelease?.status !== "admitted_unverified";
  const scanQRExpiresMs = valueMs(order?.paymentQrExpiresAtUTC);
  const qrViewKey = String(tenant?.id || "") + ":" + orderId;
  const scanQROrderReceived = order?.paymentQrMode === "confirmed_order_5m" && order?.status !== "cancelled" &&
    (order?.paymentStatus === "paid" || order?.companionKitchenRelease?.status === "admitted_unverified");
  const noticeObserved = qrNoticeState?.key === qrViewKey && qrNoticeState?.observed === true;
  const observedPending = scanQRPending && scanQRExpiresMs > qrClockMs && noticeObserved;
  // Firebase commits the notice and kitchen admission atomically. If this
  // tab actually showed the QR, preserve the source progress transition
  // even when the first observed snapshot already contains admission.
  const admittedTransition = scanQROrderReceived &&
    (noticeObserved || (qrPresentedRef.current === qrViewKey &&
    order?.companionKitchenRelease?.status === "admitted_unverified")) &&
    qrTransitionDone !== qrViewKey;
  const scanQRProcessing = observedPending || admittedTransition;
  useLayoutEffect(() => {
    if (!stylesReady || loading) return;
    if (scanQRPending && qrInitialReady === qrViewKey && scanQRExpiresMs > Date.now() && !observedPending && qrNoticeState?.key === qrViewKey && qrNoticeState?.qrVisible === true)
      qrPresentedRef.current = qrViewKey;
  }, [stylesReady, loading, scanQRPending, qrInitialReady, qrViewKey, scanQRExpiresMs, observedPending, qrNoticeState]);
  useEffect(() => {
    if (!scanQRProcessing) { qrProgressStartedRef.current = null; return; }
    if (qrProgressStartedRef.current?.key !== qrViewKey)
      qrProgressStartedRef.current = {key:qrViewKey, at:Date.now()};
    if (!admittedTransition) return;
    // Presentation only: a brief minimum for a visible spinner before the
    // existing success dialog, never delaying or changing server admission.
    const remaining = Math.max(0, 1200 - (Date.now() - qrProgressStartedRef.current.at));
    const timer = window.setTimeout(() => setQrTransitionDone(qrViewKey), remaining);
    return () => window.clearTimeout(timer);
  }, [scanQRProcessing, admittedTransition, qrViewKey]);
  const scanQRWindowActive = scanQRPending && (!scanQRExpiresMs || scanQRExpiresMs > qrClockMs);
  // Display-only transition; the QR callable still authorizes every slip.
  const qrReviewVisible = scanQRPending &&
    qrReviewState?.orderId === orderId && qrReviewState?.visible === true;
  const mayShowReceipt = Boolean(!scanQRProcessing && order && (qrReviewVisible || !successView.hideReceipt));
  const showToolbar = Boolean(!scanQRProcessing && order && (qrReviewVisible || !successView.hideToolbar));

  const tracking = trackingState(order || {});
  const trackingText = t("delivery.success.tracking.statuses." + tracking.key);
  const trackingSteps = [
    "received",
    "accepted",
    "cooking",
    "ready",
    "picked_up",
    "delivered",
  ];
  const trackingHidden = Boolean(
    successView.stripePending || successView.stripeFailed ||
    scanQRPending || scanQRProcessing,
  );
  const trackingLabelText = trackingSteps.map(key => t("delivery.success.tracking.steps." + key)).join("|");
  useLayoutEffect(() => {
    if (!stylesReady || loading || trackingHidden || !timelineRef.current) return undefined;
    const timeline = timelineRef.current;
    const viewport = timeline.parentElement;
    if (!viewport) return undefined;
    let active = true;
    let lastWidth = 0;
    const update = () => {
      if (!active || !timeline.isConnected) return;
      const width = viewport.clientWidth;
      if (!width) return;
      const steps = [...timeline.querySelectorAll(".delivery-tracking-step")];
      const labels = steps.map(step => step.querySelector(".delivery-tracking-label"));
      if (steps.length !== 6 || labels.some(label => !label)) return;
      const viewportRect = viewport.getBoundingClientRect();
      const centers = steps.map(step => {
        const rect = step.getBoundingClientRect();
        return rect.left + rect.width / 2 - viewportRect.left;
      });
      const widths = labels.map(label => label.offsetWidth);
      const heights = labels.map(label => label.offsetHeight);
      const angle = chooseTrackingLabelAngle(centers, widths, heights, width);
      const dimensions = trackingLabelDimensions(angle, widths, heights);
      setTrackingLabelLayout(previous => previous.angle === angle
        && previous.dotTop === dimensions.dotTop && previous.height === dimensions.height
        ? previous : { angle, ...dimensions });
      lastWidth = width;
    };
    update();
    const observer = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (viewport.clientWidth !== lastWidth) update();
        }) : null;
    observer?.observe(viewport);
    window.addEventListener("resize", update);
    document.fonts?.ready?.then(update).catch(() => {});
    return () => { active = false; observer?.disconnect(); window.removeEventListener("resize", update); };
  }, [stylesReady, loading, trackingHidden, trackingLabelText]);



  useEffect(() => {
    if (!stylesReady || loading || !order || !orderId) return;
    const key = "penguin:order-received:v1:" + slug + ":" + orderId;
    if (scanQRPending) pendingOrderSeenRef.current = key;
    if (scanQRProcessing || !scanQROrderReceived || orderSuccessShownRef.current === key) return;
    if (pendingOrderSeenRef.current !== key && (order.status !== "pending" && order.status !== "accepted")) return;
    if (pendingOrderSeenRef.current !== key && (valueMs(order.paymentQrExpiresAtUTC) || 0) < Date.now()) return;
    orderSuccessShownRef.current = key;
    try {
      if (sessionStorage.getItem(key) === "1") return;
      sessionStorage.setItem(key, "1");
    } catch {}
    void sweetAlert("ร้านค้าได้รับคำสั่งซื้อของคุณแล้ว • เลขที่บิล " + successView.billNo, {
      title: "รับคำสั่งซื้อสำเร็จ",
      type: "success",
      confirmText: "ติดตามคำสั่งซื้อ",
      confirmIcon: "arrow-right",
    });
  }, [stylesReady, loading, scanQRPending, scanQRProcessing, scanQROrderReceived, order, slug, orderId, successView.billNo]);
  const shareLink = String(order?.lalamoveShareLink || "").trim();
  const showTrackLink = Boolean(shareLink)
    && !["canceled", "dispatch_retry", "completed"].includes(tracking.key);

  const download = async () => {
    const node = receiptRef.current;
    if (!node || !order || downloading) return;

    setDownloading(true);
    try {
      const blob = await receiptBlob(node);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "delivery-order-" + String(order.id || orderId).slice(0, 12).toUpperCase() + ".png";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showStorefrontToast(t("delivery.success.actions.downloaded"));
    } catch (error) {
      console.error("DELIVERY_SUCCESS_DOWNLOAD_FAILED", error);
      showStorefrontToast(t("delivery.success.actions.download_failed"), "error");
    } finally {
      setDownloading(false);
    }
  };

  // Keep the original central loader mounted until the first authoritative QR
  // result AND its payment artwork are ready. Mount the child behind it so
  // its existing server polling and image preparation can run normally.
  const pageDataReady = stylesReady && !loading;
  const awaitingInitialQr = scanQRPending && qrInitialReady !== qrViewKey;
  const pageWaiting = !pageDataReady || awaitingInitialQr;

  return <>
    {pageWaiting && <PageReadyOverlay />}
    {pageDataReady && <div inert={pageWaiting?"":undefined} aria-hidden={pageWaiting?true:undefined} style={pageWaiting?{visibility:"hidden",position:"absolute",inset:0,pointerEvents:"none"}:{display:"contents"}}>
    <PublicStorefrontHeader
      title={scanQRProcessing ? "กำลังตรวจสอบการชำระเงิน" : qrReviewVisible ? "แนบหลักฐานการชำระเงิน" : scanQRWindowActive ? "สแกนจ่ายเพื่อยืนยันคำสั่งซื้อ" : scanQRPending ? "แนบหลักฐานการชำระเงิน" : t("delivery.success.header.title")}
      action={!scanQRProcessing && !showToolbar ? <Link className="btn btn-sm" id="orderAgainLink" to={orderAgainHref}><i className="bi bi-plus-circle app-icon" aria-hidden="true"></i><span>{t("delivery.success.header.order_again")}</span></Link> : null}
    />

    <main className="receipt-page">


      {/* Three high-frequency customer controls sit immediately below the
          storefront header in one equal-width card on mobile and desktop. */}
      {showToolbar && <nav className="receipt-toolbar delivery-receipt-actions"
        aria-label="การดำเนินการกับคำสั่งซื้อ">
        <a className="btn delivery-receipt-action" id="verifyLatestLink"
          href={verifyUrl || "#"} target="_blank" rel="noopener noreferrer"
          aria-label={t("delivery.success.actions.verify_latest")}
          title={t("delivery.success.actions.verify_latest")}>
          <span className="delivery-receipt-action-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="25" height="25" fill="none"
              stroke="currentColor" strokeWidth="2.3" strokeLinecap="round"
              strokeLinejoin="round" focusable="false">
              <path d="M2 12c2.5-4.2 5.8-6.3 10-6.3s7.5 2.1 10 6.3c-2.5 4.2-5.8 6.3-10 6.3S4.5 16.2 2 12Z"/>
              <circle cx="12" cy="12" r="3.2"/>
            </svg>
          </span>
          <span className="delivery-receipt-action-label">
            {t("delivery.success.actions.verify_latest")}
          </span>
        </a>
        <button className="btn btn-primary delivery-receipt-action"
          id="saveImageButton" type="button" disabled={!mayShowReceipt || downloading}
          aria-label={t(downloading ? "delivery.success.actions.creating_image" :
            "delivery.success.actions.download")}
          aria-busy={downloading}
          title={t(downloading ? "delivery.success.actions.creating_image" :
            "delivery.success.actions.download")} onClick={download}>
          <span className="delivery-receipt-action-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="23" height="23" fill="none"
              stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
              strokeLinejoin="round" focusable="false">
              <path d="M12 3v12m-5-5 5 5 5-5"/>
              <path d="M4 17v3h16v-3"/>
            </svg>
          </span>
          <span className="delivery-receipt-action-label">
            {t(downloading ? "delivery.success.actions.creating_image" :
              "delivery.success.actions.download")}
          </span>
        </button>
        <Link className="delivery-mobile-order-again" id="orderAgainMobileLink"
          to={orderAgainHref} aria-label={t("delivery.success.header.order_again")}
          title={t("delivery.success.header.order_again")}>
          <span className="delivery-receipt-action-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="23" height="23" fill="none"
              stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
              strokeLinejoin="round" focusable="false">
              <path d="M5 9h14l1 12H4L5 9Z"/>
              <path d="M8 9V6a4 4 0 0 1 8 0v3"/>
              <path d="M12 12v6m-3-3h6"/>
            </svg>
          </span>
        </Link>
      </nav>}

      {scanQRPending &&
        <CompanionConfirmedQr key={String(tenant?.id||"")+":"+orderId} tenant={tenant} order={order}
          orderId={orderId} t={t} initialQrRead={initialQrReadRef.current} onReviewStateChange={setQrReviewState} onInitialReady={setQrInitialReady} onNoticeStateChange={setQrNoticeState} onToast={showStorefrontToast} />}

      {scanQRProcessing && <div className="customer-qr-progress-overlay" id="customerQRProcessing" role="status" aria-live="polite" aria-busy="true">
        <section className="customer-qr-progress-viewport" aria-label="สถานะการตรวจสอบการชำระเงิน">
          <div className="customer-qr-progress-head">
            <span className="customer-qr-progress-head-icon" aria-hidden="true">
              <svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 7v5l3 2"/>
              </svg>
            </span>
            <div className="customer-qr-progress-head-title">
              <span>PromptPay • รอการยืนยัน</span>
              <h2>กำลังตรวจสอบการชำระเงิน</h2>
            </div>
          </div>
          <span className="customer-qr-progress-spinner" aria-hidden="true"/>
          <div className="customer-qr-progress-copy">
            <p><i className="bi bi-info-circle" aria-hidden="true"/>กรุณารอสักครู่ ไม่ต้องชำระเงินซ้ำ</p>
            <div className="customer-qr-progress-summary">
              <div className="customer-qr-progress-summary-amount">
                <span>ยอดชำระ</span>
                <strong className="customer-qr-progress-amount">{money(total)} <small>บาท</small></strong>
              </div>
              <div className="customer-qr-progress-summary-bill">
                <span>เลขที่บิล</span>
                <strong>{successView.billNo}</strong>
              </div>
            </div>
          </div>
        </section>
      </div>}
      {!scanQRProcessing && successView.orderReceived && <section className="card customer-order-received"
        id="customerQROrderReceived" role="status" data-paid={successView.verifiedPaid}>
        <span className="customer-order-received-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none"
            stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"
            strokeLinejoin="round" focusable="false">
            <path d="M5 12.5l4.5 4.5L19 7"/>
          </svg>
        </span>
        <div className="customer-order-received-copy">
          <h2>{successView.title}</h2>
          <p>{successView.note}</p>
          <small>เลขที่บิล {successView.billNo}</small>
          <div className="customer-payment-badges" aria-label="ช่องทางการชำระเงิน">
            <span className="customer-payment-badge" data-payment-method={successView.payment}>
              <i className={successView.payment === "stripe" ?
                "bi bi-credit-card" : successView.payment === "promptpay" ?
                  "bi bi-qr-code" : "bi bi-wallet2"} aria-hidden="true"/>
              {successView.badge}
            </span>
            {successView.showSandboxBadge && <span
              className="customer-payment-badge customer-payment-badge-sandbox"
              data-sandbox-badge="true">Sandbox</span>}
          </div>
        </div>
      </section>}

      {(successView.stripePending || successView.stripeFailed) &&
        <section className="card customer-stripe-payment-status"
          id="customerStripePaymentStatus" role="status"
          data-payment-state={successView.stripeFailed ? "failed" : "pending"}>
          <span className="customer-stripe-payment-status-icon" aria-hidden="true">
            <i className={successView.stripeFailed ?
              "bi bi-exclamation-circle" : "bi bi-clock-history"}/>
          </span>
          <div className="customer-stripe-payment-status-copy">
            <h2>{successView.stripeFailed ?
              "รายการชำระเงินไม่สำเร็จ" : "รอการยืนยันจาก Stripe"}</h2>
            <p>{successView.stripeFailed ?
              "รายการนี้ยังไม่ยืนยันการชำระเงิน หากมีการตัดเงินจริงกรุณาติดต่อร้านก่อนชำระซ้ำ" :
              "คำสั่งซื้อยังไม่ยืนยันชำระเงิน กรุณาตรวจสอบสถานะผ่านหน้าติดตามคำสั่งซื้อ"}</p>
            {successView.stripePending&&stripeResumeUrl&&<a className="btn btn-primary" href={stripeResumeUrl}>กลับไปชำระเงินผ่าน Stripe</a>}
            <div className="customer-payment-badges" aria-label="ช่องทางการชำระเงิน">
              <span className="customer-payment-badge" data-payment-method="stripe">Stripe</span>
              {successView.showSandboxBadge && <span
                className="customer-payment-badge customer-payment-badge-sandbox"
                data-sandbox-badge="true">Sandbox</span>}
            </div>
          </div>
        </section>}

      {!trackingHidden && <section className="delivery-tracking-card" id="deliveryTrackingCard">
        <div className="delivery-tracking-head">
          <h2>{t("delivery.success.tracking.title")}</h2>
          <span className="delivery-tracking-badge" id="deliveryTrackingBadge" role="status" aria-live="polite">
            {loading ? t("delivery.success.tracking.loading_short") : trackingText}
          </span>
        </div>

        <div className="delivery-tracking-timeline-viewport">
          <ol
            className="delivery-tracking-timeline"
            id="deliveryTrackingTimeline"
            ref={timelineRef}
            data-label-angle={trackingLabelLayout.angle}
            style={{
              "--tracking-label-rotation": "-" + trackingLabelLayout.angle + "deg",
              "--tracking-dot-top": trackingLabelLayout.dotTop + "px",
              "--tracking-height": trackingLabelLayout.height + "px",
            }}
            aria-label="ลำดับสถานะคำสั่งซื้อ"
          >
            {trackingSteps.map((key, index) => {
              const done = index < tracking.progress || (tracking.terminal && tracking.progress === 5);
              const current = index === tracking.progress && !(tracking.terminal && tracking.progress === 5);
              return <li
                className={"delivery-tracking-step" + (done ? " is-done" : "") + (current ? " is-current" : "")}
                data-tracking-step={index}
                key={key}
              >
                <span className="delivery-tracking-label">{t("delivery.success.tracking.steps." + key)}</span>
                <span className="delivery-tracking-leader" aria-hidden="true" />
              </li>;
            })}
          </ol>
        </div>

        <div className="delivery-tracking-actions">
          <span className="delivery-tracking-updated" id="deliveryTrackingUpdated">
            {order ? t("delivery.success.tracking.updated", { time: formatDeliveryTime(order.updatedAt || order.createdAt) }) : ""}
          </span>
          <a
            className="btn btn-primary"
            id="customerLalamoveTrackLink"
            href={shareLink || "#"}
            target="_blank"
            rel="noopener"
            hidden={!showTrackLink}
          >
            <i className="bi bi-truck app-icon" aria-hidden="true"></i><span>{t("delivery.success.tracking.track_driver")}</span>
          </a>
        </div>
      </section>}

      {loading ? <section className="card empty">{t("delivery.success.tracking.loading")}</section> : null}
      {errorText ? <section className="card empty">{errorText}</section> : null}

      {order?.status === "cancelled" && order?.financialReviewRequired === true &&
        <section className="card delivery-payment-review-card" role="status" aria-live="polite" data-cashier-rejected-payment>
          <div className="delivery-payment-review-header">
            <span className="delivery-payment-review-icon" aria-hidden="true"><i className="bi bi-x-circle"/></span>
            <div className="delivery-payment-review-heading">
              <small>สถานะคำสั่งซื้อ</small>
              <h3>คำสั่งซื้อถูกยกเลิก</h3>
            </div>
            <span className="badge warning">รอตรวจสอบยอดเงิน</span>
          </div>
          {order.cancellationSource === "cashier" && order.slipCheckStatus === "cashier_rejected" &&
            <p>ร้านค้าไม่อนุมัติการชำระเงินของรายการนี้</p>}
          <p>หากโอนเงินแล้วโปรดติดต่อร้านค้าพร้อมหลักฐานเดิม ระบบยังไม่ได้ยืนยันการคืนเงิน กรุณาอย่าโอนเงินซ้ำ</p>
        </section>}
      {order?.paymentStatus === "pending_verification" && order?.status !== "cancelled" && order?.paymentQrMode !== "confirmed_order_5m" && !scanQRWindowActive &&
        <section className="card delivery-payment-review-card" id="customerPaymentReviewNotice"
          role="status" aria-live="polite" data-public-order-unverified="true">
          <div className="delivery-payment-review-header">
            <span className="delivery-payment-review-icon" aria-hidden="true">
              <i className="bi bi-shield-check" /></span>
            <div className="delivery-payment-review-heading">
              <small>การตรวจสอบยอดชำระ</small>
              <h3>ยังไม่ยืนยันรับเงิน</h3>
            </div>
            <span className="badge warning">รอตรวจสอบ</span>
          </div>
          {order.bankTransferReviewFlow==="notification_first"&&
            <div className="receipt-row" data-notification-first-success>
              <strong>ยอดคำสั่งซื้อทดสอบ</strong><strong>{formatNumber(Number(order.totalAmount||0),{minimumFractionDigits:2,maximumFractionDigits:2})} บาท</strong>
            </div>}
          {order.bankTransferReviewFlow==="notification_first"&&<p>โหมดทดสอบ ไม่ต้องโอนเงินจริง สามารถแนบไฟล์ตัวอย่างเพื่อทดสอบการส่งหลักฐานของบิลนี้ได้</p>}
          <p>บันทึกออเดอร์แล้ว แต่หลักฐานธนาคารหรือการแจ้งเงินเข้ายังไม่ใช่ผลยืนยันการชำระเงิน
            โปรดอย่าโอนเงินซ้ำ หากโอนแล้วกรุณาติดต่อร้านค้าพร้อมสลิปต้นฉบับของรายการเดิม</p>
          {order?.companionKitchenRelease?.status === "admitted_unverified" &&
            <p>รายการนี้เข้าครัวในสถานะรอตรวจรับเงินจริงโดยร้านค้า
              และยังไม่อนุญาตเรียกผู้จัดส่งจากการแจ้งเงินเข้าที่ยังไม่ผ่านการยืนยัน</p>}
          <DeliveryPaymentCorrection tenant={tenant} order={order}
            orderId={orderId} onToast={showStorefrontToast}/>
        </section>}
      {mayShowReceipt ? <section className="receipt" id="customerReceipt" ref={receiptRef}>
        <OrderCancellationWatermark order={order} t={t} />
        <div className="receipt-header">
          <h1 id="shopName">{shopName}</h1>
          <div id="shopAddress">{settings.shopAddress || ""}</div>
          <div id="shopPhone">{settings.shopPhone ? t("delivery.success.shop_phone", { phone: settings.shopPhone }) : ""}</div>
          <strong>{t("delivery.success.receipt.evidence")}</strong>
        </div>

        <hr className="receipt-rule" />

        <div className="receipt-row"><span>{t("cashier_documents.receipt.bill_number")}</span><strong id="receiptNumber">{successView.billNo}</strong></div>
        <div className="receipt-row"><span>{t("delivery.success.receipt.fields.date")}</span><span id="receiptDate">{formatDeliveryTime(order.createdAt || order.createdAtText)}</span></div>
        <div className="receipt-row"><span>{t("delivery.success.receipt.fields.payment")}</span><strong id="receiptPayment">{paymentText}</strong></div>

        <hr className="receipt-rule" />

        <div><strong>{t("delivery.success.receipt.fields.recipient")}:</strong> <span id="receiptRecipient">{order.recipientName || "-"}</span></div>
        <div><strong>{t("delivery.success.receipt.fields.phone")}:</strong> <span id="receiptPhone">{order.recipientPhone || "-"}</span></div>
        <div><strong>{t("delivery.success.receipt.fields.address")}:</strong> <span id="receiptAddress">{order.deliveryAddress || "-"}</span></div>
        <div><strong>{t("delivery.success.receipt.fields.zone")}:</strong> <span id="receiptDeliveryZone">{deliveryZoneText}</span></div>

        <hr className="receipt-rule" />

        <table className="receipt-items receipt-items-3col">
          <thead>
            <tr>
              <th>{t("delivery.success.receipt.fields.item")}</th>
              <th className="num receipt-unit">{t("delivery.success.receipt.fields.price")}</th>
              <th className="num receipt-line-total">{t("delivery.success.receipt.fields.total")}</th>
            </tr>
          </thead>
          <tbody id="receiptItems">
            {items.map((item, index) => <Fragment key={(item.menuId || item.name || "item") + index}>
              <ReceiptOriginalItemRow item={item} money={money}/>
              <tr>
              <td className="receipt-item-name">
                <div className="receipt-item-line">
                  <span className="receipt-item-text" title={item.name}>{deliveryReceiptItemLabel(item)}</span>
                </div>
                {item.note ? <div className="receipt-item-note">{item.note}</div> : null}
              </td>
              <td className="num receipt-unit">{money(item.price)}</td>
              <td className="num receipt-line-total">{money(Number(item.qty || 0) * Number(item.price || 0))}</td>
              </tr>
            </Fragment>)}
          </tbody>
        </table>

        <hr className="receipt-rule" />

        <div className="receipt-row"><span>{t("delivery.success.receipt.fields.subtotal")}</span><span><span id="receiptSubtotal">{money(subtotal)}</span> {t("delivery.success.receipt.unit_baht")}</span></div>
        <div className="receipt-row"><span>{t("delivery.success.receipt.fields.delivery_fee")}</span><span><span id="receiptDeliveryFee">{money(fee)}</span> {t("delivery.success.receipt.unit_baht")}</span></div>
        <div className="receipt-row delivery-before-discount-total">
          <span>ยอดรวมก่อนส่วนลด</span>
          <span><strong id="receiptBeforeDiscountTotal">{money(deliveryReceiptTotals(order,subtotal).beforeDiscount)}</strong> {t("delivery.success.receipt.unit_baht")}</span>
        </div>
        {Number(order?.deliveryPromotionDiscount || 0)>0 &&
          <div className="receipt-row delivery-promotion-discount-row" id="receiptDeliveryPromotionDiscount">
            <span>ส่วนลดค่าจัดส่งตามยอดอาหาร</span>
            <span>−{money(order.deliveryPromotionDiscount)} {t("delivery.success.receipt.unit_baht")}</span>
          </div>}
        <div className="receipt-row receipt-total">
          <span>{t("delivery.success.receipt.fields.net_total")}</span>
          <span id="receiptTotal"><RevisedOrderNet order={order} current={total}
            money={money} unit={t("delivery.success.receipt.unit_baht")} /></span>
        </div>

        <div id="receiptNoteWrap" hidden={!order.note}>
          <hr className="receipt-rule" />
          <strong>{t("delivery.success.receipt.fields.note")}</strong>
          <div id="receiptNote">{order.note || ""}</div>
        </div>

        <hr className="receipt-rule" />

        <div className="receipt-header">
          <div id="verifyQr" style={{ width: 120, height: 120, margin: "0 auto" }}>
            {verifyQr ? <img src={verifyQr} width="120" height="120" alt={t("delivery.success.receipt.verify_qr.title")} /> : null}
          </div>
          <div>{t("delivery.success.receipt.verify_qr.title")}</div>
          <small>{t("delivery.success.receipt.verify_qr.note")}</small>
        </div>
      </section> : null}
    </main>

    <PublicStorefrontFooter />
    </div>}
  </>;
}
