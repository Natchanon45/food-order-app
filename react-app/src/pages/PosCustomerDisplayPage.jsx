import {useQuickOrderPayment} from "@/hooks/useQuickOrderPayment";
import {QuickOrderPaymentPanel} from "@/components/QuickOrderPaymentPanel";
import "@/ui/react-port-pos-customer-display.css";
import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { LocaleSwitcher } from "@/components/LocaleSwitcher";
import { PageReadyOverlay } from "@/components/PageReadyOverlay";
import { useAuth } from "@/auth/AuthProvider";
import { useTenant } from "@/tenant/TenantProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { useParityPage } from "@/hooks/useParityPage";
import { watchCustomerDisplay } from "@/data/operationalData";
import { qrDataUrl } from "@/utils/localQr";
import { displaySnapshotAvailable, displaySnapshotMatchesScope } from "@/data/customerDisplayPresentation.mjs";
import { PosCustomerDisplayPayment } from "@/components/PosCustomerDisplayPayment";
import "@/ui/pos-customer-display-connection.css";

const DEFAULT_DISPLAY_ID = "main-register";
const safeId = value => String(value || "").trim().replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || DEFAULT_DISPLAY_ID;
const millis = value => {
  if (!value) return 0;
  if (typeof value?.toMillis === "function") {
    const result = Number(value.toMillis());
    return Number.isFinite(result) ? result : 0;
  }
  if (Number.isFinite(Number(value?.seconds))) return Number(value.seconds) * 1000;
  if (value instanceof Date) {
    const result = value.getTime();
    return Number.isFinite(result) ? result : 0;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
};
const money = (value, formatNumber) => formatNumber(Number(value || 0), { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PosCustomerDisplayPage() {
  const authState = useAuth();
  const tenantState = useTenant();
  const { profile } = authState;
  const { tenant } = tenantState;
  const { t, formatNumber } = useI18n();
  const stylesReady = useParityPage({
    title: t("pos_customer_display.meta_title"),
    bodyClass: "pos-customer-display-page",
    disabledGlobalStyles: ["app.css", "icons.css", "shared-responsive.css"],
    styles: [
      "pos-locale-switcher-placement.css",
      "retail-customer-display.css",
      "retail-customer-display-responsive.css",
      "retail-customer-display-qr-consistency.css",
    ],
  });
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const displayId = useMemo(() => safeId(params.get("displayId") || params.get("registerId") || DEFAULT_DISPLAY_ID), [params]);
  const registerId = useMemo(() => safeId(params.get("registerId") || displayId), [params, displayId]);
  const [cartSnapshot, setSnapshot] = useState(null);
  const [ready, setReady] = useState(false);
  const [watchError,setWatchError]=useState(false);
  const [cached,setCached]=useState(false);
  const [online,setOnline]=useState(()=>navigator.onLine);
  const [retry,setRetry]=useState(0);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [pairingOpen, setPairingOpen] = useState(false);
  const electronic=useQuickOrderPayment(tenant?.id,displayId,Boolean(profile)&&authState.status==="ready"&&tenantState.status==="ready");
  const lockedPayment=electronic.payment;
  const settledCustomerPayment=lockedPayment?.terminalVerified===true&&lockedPayment.state==="paid";
  const hideLegacyPayment=electronic.active&&(!electronic.ready||Boolean(electronic.error)||electronic.enabled&&electronic.methods.includes(electronic.preference));
  const snapshot=lockedPayment?{
    ...cartSnapshot,displayId,tenantId:tenant?.id,items:lockedPayment.items||[],subtotal:lockedPayment.amount,beforeVat:lockedPayment.amount,
    total:lockedPayment.amount,discount:0,vatAmount:0,vatMode:"none",status:lockedPayment.state==="paid"&&lockedPayment.terminalVerified?"paid":"editing",paymentQr:null,
    customerName:"",customerDisplayName:"",customerDisplayPhone:""
  }:cartSnapshot;


  useEffect(() => {
    if (!tenant?.id || authState.status!=="ready" || tenantState.status!=="ready" || !profile) return undefined;
    let alive=true;
    setReady(false);setSnapshot(null);setWatchError(false);setCached(false);
    const stop = watchCustomerDisplay(
      tenant.id,
      displayId,
      (value, metadata) => {
        if(!alive)return;
        const available=displaySnapshotAvailable(metadata);
        const matches=displaySnapshotMatchesScope(value,tenant.id,displayId);
        setSnapshot(available && matches ? value : null);
        setCached(!available);setReady(true);setWatchError(available && !matches);
      },
      error => { console.error("POS_CUSTOMER_DISPLAY_WATCH_FAILED", error); if(alive){setSnapshot(null);setWatchError(true);setReady(true);} },
    );
    return ()=>{alive=false;stop?.();};
  }, [tenant?.id, displayId,retry,authState.status,tenantState.status,profile?.uid]);

  useEffect(() => {
    const offline=()=>{setOnline(false);setSnapshot(null);setCached(true);};
    const reconnect=()=>{setOnline(true);setRetry(value=>value+1);};
    window.addEventListener("offline",offline);
    window.addEventListener("online",reconnect);
    return()=>{window.removeEventListener("offline",offline);window.removeEventListener("online",reconnect);};
  }, []);

  useEffect(() => {
    const handler = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch (error) {
      console.warn("POS_CUSTOMER_DISPLAY_FULLSCREEN_FAILED", error);
    }
  };

  const items = useMemo(() => [...(Array.isArray(snapshot?.items) ? snapshot.items : [])]
    .sort((a, b) => (Number(b.touchedAt || 0) - Number(a.touchedAt || 0)) || (Number(b.sortIndex || 0) - Number(a.sortIndex || 0))), [snapshot?.items]);
  const totalQuantity = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const updatedAt = millis(snapshot?.updatedAt);
  const pairingUrl = useMemo(() => {
    const targetPath = displayId.startsWith("quick-order-") ? "/cashier/quick-order" : "/pos";
    const url = new URL(targetPath, location.origin);
    url.searchParams.set("registerId", registerId);
    url.searchParams.set("displayId", displayId);
    return url.href;
  }, [registerId, displayId]);
  const pairingQr = useMemo(() => qrDataUrl(pairingUrl, { size: 260, margin: 4 }), [pairingUrl]);

  if (authState.status === "loading" || tenantState.status === "loading" || !stylesReady || (tenant?.id && profile && authState.status==="ready" && tenantState.status==="ready" && !ready)) {
    return <PageReadyOverlay context={t("pos_customer_display.header.title")} title={t("shared.state.loading")} message={t("shared.state.please_wait")} />;
  }
  if (!profile) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (!tenant) return <Navigate to="/" replace />;
  if(authState.status !== "ready" || tenantState.status !== "ready")
    return <PageReadyOverlay error title={t("pos_customer_display.header.title")} message={t("pos_customer_display.status.connection_wait")} onRetry={()=>location.reload()}/>;
  if(watchError || cached || !online)return <PageReadyOverlay error title={t("pos_customer_display.header.title")} message={t("pos_customer_display.status.connection_wait")} onRetry={()=>setRetry(v=>v+1)}/>;

  return (
    <div className="display-shell">
      <header className="display-header">
        <div className="brand"><div><strong>{t("pos_customer_display.header.title")}</strong><span>{t("pos_customer_display.header.subtitle")}</span></div></div>
        <div id="displayStatus" className="display-status">
          {updatedAt
            ? t("pos_customer_display.status.connected", { display: snapshot?.displayId || displayId })
            : t("pos_customer_display.status.waiting", { display: displayId })}
        </div>
        <div id="displayHeaderActions" className="display-header-actions" data-pos-locale-switcher-target>
          <button id="customerDisplayFullscreen" className="display-header-button" type="button" aria-label={t(fullscreen ? "pos_customer_display.header.fullscreen_exit" : "pos_customer_display.header.fullscreen_open")} title={t(fullscreen ? "pos_customer_display.header.fullscreen_exit" : "pos_customer_display.header.fullscreen_open")} onClick={toggleFullscreen}>
            <i className={"bi " + (fullscreen ? "bi-fullscreen-exit" : "bi-arrows-fullscreen")} aria-hidden="true"></i>
          </button>
          <div id="displayPairingCard" className={"pairing-card pairing-card-compact" + (pairingOpen ? " is-open" : "")}>
            <button className="pairing-toggle" type="button" aria-label={t("pos_customer_display.pairing.show_aria")} title={t("pos_customer_display.pairing.show_aria")} aria-expanded={pairingOpen} onClick={() => setPairingOpen(value => !value)}>
              <span className="pairing-mini-icon" aria-hidden="true"><i className="bi bi-qr-code"></i></span>
            </button>
            <div id="pairingPanel" className="pairing-panel" aria-label={t("pos_customer_display.pairing.panel_aria")}>
              <div className="pairing-copy">
                <div className="pairing-label">{t("pos_customer_display.pairing.label")}</div>
                <strong>{t("pos_customer_display.pairing.scan")}</strong>
                <span>{t("pos_customer_display.pairing.display", { display: displayId })}</span>
                <small>{t("pos_customer_display.pairing.help")}</small>
                <a className="pairing-link" href={pairingUrl} target="_blank" rel="noopener noreferrer"><i className="bi bi-box-arrow-up-right app-icon" aria-hidden="true"/><span>{t("pos_customer_display.pairing.open")}</span></a>
              </div>
              <div className="pairing-qr-wrap"><img className="pairing-qr" src={pairingQr} alt={t("pos_customer_display.pairing.qr_alt", { display: displayId })} /><div className="pairing-display-id">{displayId}</div></div>
            </div>
          </div>
          <LocaleSwitcher style={{ marginLeft: 0, marginRight: 0 }} />
        </div>
      </header>

      <main className={"display-main" + (displayId.startsWith("quick-order-") ? " display-main--quick-order" : "") + (lockedPayment ? " display-main--electronic"+(lockedPayment.method==="stripe_connect"?" display-main--stripe":"")+(settledCustomerPayment?" display-main--settled":"") : "")}>
        <section className="welcome-card">
          <div><div className="customer-label">{t("pos_customer_display.customer.label")}</div><div id="customerName" className="customer-name">{snapshot?.customerDisplayName || snapshot?.customerName || t("pos_customer_display.customer.walk_in")}</div><div id="customerPhone" className="customer-phone">{snapshot?.customerDisplayPhone || ""}</div></div>
          {!settledCustomerPayment&&<div className="promo-box">{t("pos_customer_display.customer.notice")}</div>}
        </section>

        <section className="cart-card">
          <div className="cart-head"><h1>{t("pos_customer_display.cart.title")}</h1><span id="cartCount" className="cart-count">{t("pos_customer_display.cart.count", { count: formatNumber(totalQuantity) })}</span></div>
          <div id="cartList" className="cart-list">
            {items.length ? items.map((item, index) => <article className="cart-item" key={item.id || index}><div><strong>{item.name}</strong><small>{item.meta || (lockedPayment&&Number(item.qty)>0?money(Number(item.total)/Number(item.qty),formatNumber)+" บาท":"")}{item.meta||(lockedPayment&&Number(item.qty)>0)?" • ":""}{t("pos_customer_display.cart.quantity", { quantity: formatNumber(Number(item.qty || 0)) })}</small></div><div className="cart-item-total">{money(item.total, formatNumber)}</div></article>) : <div className="cart-empty">{t("pos_customer_display.cart.empty")}</div>}
          </div>
        </section>

        <section className="total-card">
          <div className="total-summary">
            {!lockedPayment&&<>
            <div className="total-row"><span>{t("pos_customer_display.total.subtotal")}</span><strong id="subtotal">{money(snapshot?.subtotal, formatNumber)}</strong></div>
            <div className="total-row"><span>{t("pos_customer_display.total.discount")}</span><strong id="discount">{money(snapshot?.discount, formatNumber)}</strong></div>
            <div className="total-row"><span>{t("pos_customer_display.total.before_vat")}</span><strong id="beforeVat">{money(snapshot?.beforeVat, formatNumber)}</strong></div>
            <div className="total-row"><span>VAT</span><strong id="vatAmount">{money(snapshot?.vatAmount, formatNumber)}</strong></div>
            <div className="total-row"><span>{t("pos_customer_display.total.vat_mode")}</span><strong id="vatMode">{snapshot?.vatMode === "exclude" ? t("pos_customer_display.total.exclude_vat") : snapshot?.vatMode === "include" ? t("pos_customer_display.total.include_vat") : "-"}</strong></div>
            </>}
            <div className="total-row grand-row"><span>{t("pos_customer_display.total.net_total")}</span><strong id="grandTotal">{money(snapshot?.total, formatNumber)}</strong></div>
          </div>

          {lockedPayment?<QuickOrderPaymentPanel payment={lockedPayment} error={electronic.error} money={value=>money(value,formatNumber)} customer/>:
            !hideLegacyPayment?<PosCustomerDisplayPayment snapshot={snapshot} tenantId={tenant.id} displayId={displayId} t={t} formatNumber={formatNumber}/>:null}
          <div id="displayThanks" className="display-thanks" hidden={snapshot?.status === "paid"&&!settledCustomerPayment}>{t("pos_customer_display.payment.thanks")}</div>
          <div id="paidState" className="paid-state" hidden={snapshot?.status !== "paid"||settledCustomerPayment}>{t("pos_customer_display.payment.thanks")}</div>
        </section>
      </main>
      <footer className="display-footer"><span></span><span id="updatedAt">{updatedAt ? t("pos_customer_display.status.updated", { time: new Date(updatedAt).toLocaleTimeString("th-TH", {timeZone:"Asia/Bangkok"}) }) : ""}</span></footer>
    </div>
  );
}
