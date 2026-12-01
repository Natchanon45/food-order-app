import { deliveryStaffVisible } from "@/data/deliveryStaffVisibility.js";
import "@/ui/react-port-cashier.css";
import "@/ui/react-port-order-header-compact.css";
import { placeWithFreshLalamoveQuote, lalamoveFeeChanged } from "@/data/cashierLalamoveRequote.mjs";
import { DeliveryOrderHeading } from "@/components/DeliveryOrderHeading";
import { TelegramOrderFocus } from "@/components/TelegramOrderFocus";
import { OriginalItemLine, RevisedOrderNet } from "@/components/OrderRevisionDisplay";
import { originalItemRevision } from "@/data/orderRevision.mjs";
import { paidTakeawayAwaitingHandover } from "@/data/cashierPickupState.js";
import { cashierCancellationErrorKey } from "@/data/cashierCancellationError.mjs";
import { hideCashierWholeOrderCancel } from "@/utils/cashierLalamoveCancelVisibility.mjs";
import { deliveryReceiptTotals } from "@/utils/deliveryReceiptTotal.mjs";
import "@/ui/cashier-source-safe-actions.css";
import "@/ui/cashier-source-delivery-heading.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { getDownloadURL, ref as storageRef } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import { useAuth } from "@/auth/AuthProvider";
import { CashierOrderNotifier } from "@/components/CashierOrderNotifier";
import { LocaleSwitcher } from "@/components/LocaleSwitcher";
import { PageReadyOverlay } from "@/components/PageReadyOverlay";
import { ParityFooter } from "@/components/ParityFooter";
import { UserMenu } from "@/components/UserMenu";
import { sweetConfirm, sweetPrompt } from "@/components/sweetDialog";
import { functions, storage } from "@/firebase/client";
import {
  assignWalkInTable,
  cancelLalamoveDispatch,
  getOperationalStoreSettings,
  getOperationalOrderFromServer,
  cashierRecordCashReceipt,
  cashierPickupAction,
  cashierCancelOrderSafely,
  cancelUnpaidWalkIn,
  cancelReviewedWalkIn,
  settleUnpaidWalkIn,
  moveTableSession,
  placeLalamoveDispatch,
  quoteLalamoveDispatch,
  refreshLalamoveDispatch,
  settleTableSession,
  updateOperationalOrder,
  updateOperationalTable,
  watchOperationalOrders,
  watchOperationalTables,
} from "@/data/operationalData";
import { useI18n } from "@/i18n/I18nProvider";
import { useParityPage } from "@/hooks/useParityPage";
import { walkInCashierPending } from "@/data/walkInLifecycle.mjs";
import { useLalamoveAutoRefresh } from "@/hooks/useLalamoveAutoRefresh";
import { cashierSlipReviewSummary } from "@/utils/cashierSlipReview";
import { useTenant } from "@/tenant/TenantProvider";
import { qrDataUrl } from "@/utils/localQr";
import { deliveryDriverMapsUrl, isSelfDeliveryOrder } from "@/utils/deliveryDriverShare";
import { validDeliveryLocation } from "@/utils/deliveryLocationPolicy";
import { openReceiptPrintLoading, updateReceiptPrintLoading } from "@/utils/receiptPrintWindow";

const LALAMOVE_STATUS_COOLDOWN_MS = 10000;
const FINISHED_LALAMOVE = new Set(["COMPLETED", "CANCELED", "CANCELLED", "REJECTED", "EXPIRED"]);

function cashierRoute(path = "") {
  return `/cashier${path}`;
}

function translated(t, key, fallback) {
  const value = t(key);
  return value === key ? fallback : value;
}

function showToast(message, type = "success") {
  const el = document.createElement("div");
  el.className = `app-toast ${type === "error" ? "error" : "success"}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.setAttribute("aria-live", "polite");
  el.innerHTML = `<span class="app-toast-icon" aria-hidden="true"><i class="bi bi-${type === "error" ? "x-circle" : "check-circle"} app-icon"></i></span><span class="app-toast-message"></span>`;
  el.querySelector(".app-toast-message").textContent = String(message || "");
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  window.setTimeout(() => {
    el.classList.remove("show");
    window.setTimeout(() => el.remove(), 250);
  }, 3200);
}

function valueToDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (value?.seconds) return new Date(Number(value.seconds) * 1000);
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function displayTime(order) { return order.createdAt || order.createdAtText || order.updatedAt; }
function isLalamoveDelivery(order) {
  return order?.orderType === "delivery" && String(order?.deliveryProvider || "").toLowerCase() === "lalamove";
}
function lalamoveStatus(order) { return String(order?.lalamoveOrderStatus || "").toUpperCase(); }
function lalamoveDeliveryCompleted(order) {
  return isLalamoveDelivery(order) && lalamoveStatus(order) === "COMPLETED";
}
function lalamoveCompletionStale(order) {
  return lalamoveDeliveryCompleted(order)
    && !["paid", "completed"].includes(String(order?.status || "").toLowerCase());
}
function lalamoveDispatchFinished(order) { return FINISHED_LALAMOVE.has(lalamoveStatus(order)); }
function lalamoveCanCancel(order) {
  return Boolean(order?.lalamoveOrderId)
    && !["PICKED_UP", "COMPLETED", "CANCELED", "CANCELLED", "REJECTED", "EXPIRED"].includes(lalamoveStatus(order));
}
function lalamoveCanRetry(order) {
  return Boolean(order?.lalamoveOrderId) && ["CANCELED", "CANCELLED", "REJECTED", "EXPIRED"].includes(lalamoveStatus(order));
}
function isLalamoveCod(order) {
  return isLalamoveDelivery(order)
    && String(order?.paymentMethod || "").toLowerCase() === "cod";
}
function lalamoveCodAwaitingSettlement(order) {
  return isLalamoveCod(order)
    && lalamoveDeliveryCompleted(order)
    && String(order?.paymentStatus || "").toLowerCase() !== "paid";
}
function lalamoveDispatchReady(order) {
  const paymentReady = order?.paymentStatus === "paid"
    || (isLalamoveCod(order) && order?.paymentStatus === "unpaid");
  return isLalamoveDelivery(order)
    && paymentReady
    && ["ready", "served", "paid"].includes(String(order?.status || "").toLowerCase());
}
function isWaitingQueuePlaceholder(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  return Boolean(order?.waitingQueueId)
    && Number(order?.roundNumber || 0) === 0
    && items.length === 0
    && Number(order?.totalAmount ?? order?.total ?? 0) === 0;
}
function activeOrders(orders, tables = []) {
  return orders.filter(order => {
    if (!deliveryStaffVisible(order)) return false;
    if (isWaitingQueuePlaceholder(order) || order.status === "cancelled") return false;
    if (lalamoveCodAwaitingSettlement(order)) return true;
    if (order.status === "delivered" && order.paymentStatus === "paid") return false;
    // A legacy picked-up Takeaway might still have status "ready"; the
    // pickupStatus and signed completed transition must both hide it.
    if (order.orderType === "takeaway" && order.pickupStatus === "picked_up") return false;
    if (paidTakeawayAwaitingHandover(order)) return true;
    if (order.orderType==="delivery"&&order.deliveryProvider==="self"&&order.paymentMethod==="cod"&&order.paymentStatus==="unpaid"&&order.status==="completed") return true;
    if (order.status === "completed" || lalamoveDeliveryCompleted(order)) return false;
    if (order.orderType === "walkin") return walkInCashierPending(order, tables);
    if (order.status !== "paid") return true;
    return isLalamoveDelivery(order) && !lalamoveDispatchFinished(order);
  });
}
function isWalkIn(order) { return order?.orderType === "walkin"; }
function isTableOrder(order) {
  const type = String(order?.orderType || "").toLowerCase();
  if (type === "table") return true;
  if (["delivery", "takeaway", "walkin"].includes(type)) return false;
  return Boolean(order?.tableCode && order?.tableToken);
}
function isServed(order) { return order?.status === "served"; }
function tableGroupKey(order) { return order.tableToken || `table:${order.tableCode}`; }
function queueSequence(order) {
  const explicit = Number(order?.queueSequence);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const parsed = Number(String(order?.queueNo || "").replace(/\D/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}
function normalizeCashierOrders(orders = []) {
  return orders.map(order => order.orderType === "takeaway"
    && order.status === "served"
    && order.pickupStatus !== "picked_up"
    ? { ...order, status: "ready", pickupStatus: order.pickupStatus === "served" ? "ready" : order.pickupStatus }
    : order);
}

function QueueHeading({ order, title, t, formatTime }) {
  return <div className="order-heading-with-queue">
    <span className="order-queue-badge"><small>{t("cashier_documents.receipt.bill_number")}</small><strong>{order.billNo || order.billId || "-"}</strong></span>
    <div><h2 style={{ margin: 0 }}>{title}</h2><small>{formatTime(displayTime(order))}{order.queueNo ? " · " + t("cashier.queue.number") + ": " + order.queueNo : ""}</small></div>
  </div>;
}
function ItemRows({ order, t, money }) {
  return <ul className="order-items">{(order.items || []).map((item, index) => (
    <li key={`${order.id}-${index}`} style={item.cancelled ? { opacity: .5, textDecoration: "line-through" } : undefined}>
      <OriginalItemLine item={item} money={money} showAmount />
      <div>{Number(item.qty || 0)} × {String(item.name || "")}{item.isGift === true ? ` ${t("cashier.items.gift_suffix")}` : ""}
        <strong style={{ float: "right" }}>{item.cancelled ? t("cashier.items.cancelled") : money(Number(item.qty || 0) * Number(item.price || 0))}</strong>
      </div>
      {item.note || (!originalItemRevision(item) && (item.replacedFromName || (item.originalQty && Number(item.originalQty) !== Number(item.qty)))) ? (
        <div className="menu-category" style={{ marginTop: 3, lineHeight: 1.35 }}>
          {item.note ? <small><strong>{t("cashier.items.note_label")}</strong> {item.note}</small> : null}
          {item.note && !originalItemRevision(item) && (item.replacedFromName || (item.originalQty && Number(item.originalQty) !== Number(item.qty))) ? <br /> : null}
          {!originalItemRevision(item) && item.replacedFromName ? <small><strong>{t("cashier.items.changed_from_label")}</strong> {item.replacedFromName}</small> : null}
          {!originalItemRevision(item) && item.replacedFromName && item.originalQty && Number(item.originalQty) !== Number(item.qty) ? <br /> : null}
          {!originalItemRevision(item) && item.originalQty && Number(item.originalQty) !== Number(item.qty) ? <small><strong>{t("cashier.items.original_qty_label")}</strong> {item.originalQty}</small> : null}
        </div>
      ) : null}
    </li>
  ))}</ul>;
}
function OrderNote({ order, t }) {
  return order.note ? <div className="card" style={{ marginTop: 10, padding: "10px 12px", boxShadow: "none", background: "#fff8e8" }}>
    <strong>{t("cashier.items.order_note_title")}</strong><div style={{ marginTop: 4 }}>{order.note}</div>
  </div> : null;
}
function qrLateSlipReview(order) {
  return order?.orderType==="delivery" && order.paymentMethod==="promptpay" &&
    order.paymentStatus==="pending_verification" && order.status==="pending" &&
    order.paymentQrMode==="confirmed_order_5m" && order.paymentQrSlipFallbackStatus==="submitted" &&
    order.paymentReviewRequired===true && order.slipCheckStatus==="manual_review" &&
    Boolean(order.paymentSlipPath) && !order.companionKitchenRelease;
}
function paymentLabel(order, t) {
  if (order.paymentStatus === "paid" && order.status === "served") return t("cashier.payment.paid_waiting_close");
  if (order.paymentStatus === "paid") return t("cashier.payment.confirmed");
  if(order.paymentMethod==="stripe_connect"&&order.paymentStatus==="pending_verification")
    return "รอ Stripe Connect ยืนยันยอด (Sandbox)";
  if(order.paymentMethod==="stripe_connect"&&order.paymentStatus==="unpaid")
    return "Stripe Connect ยังไม่ชำระเงิน (Sandbox)";
  if (order.paymentStatus === "pending_verification") {
    if (qrLateSlipReview(order) || (order.bankTransferReviewFlow === "notification_first" && order.bankSlipRecheck === "requested" && !order.companionKitchenRelease))
      return "Android/LINE จับคู่ไม่ได้ • รอแคชเชียร์ตรวจเงินจริงและอนุมัติ";
    if (order.bankTransferReviewFlow === "notification_first" && !order.paymentSlipPath && !order.companionKitchenRelease)
      return "รอเงินเข้าจาก Android/LINE • ลูกค้าต้องแนบสลิปหากไม่จับคู่";
    if (order.companionKitchenRelease?.status === "admitted_unverified")
      return "Android/LINE จับคู่ผ่านและส่งครัวแล้ว • รอแคชเชียร์ตรวจรับเงินจริง";
    if (order.companionAutoOCRReview?.status === "matched_unverified")
      return "Google Vision OCR เทียบยอด/บัญชี/เวลาแล้ว • ยังรอตรวจรับชำระ";
    if (order.cashierSlipUnavailableManualEligible === true) return "ระบบตรวจสลิปยังไม่พร้อม — รอแคชเชียร์ยืนยันหรือยกเลิก";
    const review = cashierSlipReviewSummary(order, t);
    if (review?.rejected) return review.text;
    if (order.orderType === "delivery" && order.paymentMethod === "promptpay")
      return t("cashier.payment.slip_pending_system");
    if (order.paymentReviewRequired === true) return t("cashier.payment.slip_manual_pending");
    if (order.slipCheckStatus === "matched") return t("cashier.payment.slip_auto_pending");
    return t("cashier.payment.slip_pending");
  }
  if (order.paymentMethod === "cod") return t("cashier.payment.cod");
  return t("cashier.payment.waiting");
}
function statusLabel(order, t) {
  const key = `shared.status.${order?.status || "pending"}`;
  return t(key);
}
// One semantic delivery group across quotation and live courier states.
function CashierLalamoveFieldset({ t, tone = "neutral", children }) {
  return <fieldset className={"card cashier-lalamove-fieldset cashier-lalamove-fieldset--" + tone}>
    <legend className="cashier-lalamove-legend">{t("cashier.lalamove.title")}</legend>
    {children}
  </fieldset>;
}

function LalamoveDispatch({ order, t, money, busy, onQuote, onPlace, onRefresh, onCancel }) {
  if (!isLalamoveDelivery(order)) return null;
  const id = String(order.lalamoveOrderId || "");
  const status = lalamoveStatus(order);
  const codLine = isLalamoveCod(order)
    ? <div className="menu-category" style={{ marginTop: 4, fontWeight: 700, color: "#7c5a00" }}>{t("cashier.lalamove.cod_collect", { amount: money(Number(order.lalamoveCodAmount || order.totalAmount || 0)) })}</div>
    : null;

  if (id) {
    const shareLink = String(order.lalamoveShareLink || "");
    const canTrack = shareLink && !["CANCELED", "CANCELLED", "REJECTED", "EXPIRED"].includes(status);
    const statusKey = status ? `cashier.lalamove.statuses.${status.toLowerCase()}` : "cashier.lalamove.status_waiting";
    return <CashierLalamoveFieldset t={t} tone="success">
      <div className="cashier-lalamove-info-row">
        <span className="cashier-lalamove-order-id" title={"Order ID: " + id}>Order ID: {id}</span>
        <span className="badge cashier-lalamove-status-badge">{t(statusKey)}</span>
      </div>
      {codLine}
      {lalamoveCodAwaitingSettlement(order) ? <div className="menu-category" style={{ marginTop: 6, fontWeight: 800, color: "#9a6700" }}>{t("cashier.lalamove.cod_waiting_settlement")}</div> : null}
      <div className="order-actions cashier-lalamove-management-actions" style={{ marginTop: 8 }}>
        <button className="btn btn-danger btn-sm cashier-lalamove-cancel-action" type="button"
          disabled={busy || !lalamoveCanCancel(order)}
          aria-label={t("cashier.lalamove.cancel")} title={t("cashier.lalamove.cancel")}
          onClick={() => onCancel(order)}>
          <i className="bi bi-x-circle app-icon" aria-hidden="true" />
          <span className="cashier-lalamove-label-full">{t("cashier.lalamove.cancel")}</span>
          <span className="cashier-lalamove-label-short" aria-hidden="true">ยกเลิก</span>
        </button>
        <div className="cashier-lalamove-management-primary-actions">
          {canTrack ? <a className={status === "COMPLETED" ? "btn btn-sm" : "btn btn-warning btn-sm"} href={shareLink}
            target="_blank" rel="noopener noreferrer"
            aria-label={t(status === "COMPLETED" ? "cashier.lalamove.delivery_details" : "cashier.lalamove.tracking")}
            title={t(status === "COMPLETED" ? "cashier.lalamove.delivery_details" : "cashier.lalamove.tracking")}>
            <i className={status === "COMPLETED" ? "bi bi-receipt" : "bi bi-geo-alt"} aria-hidden="true" />
            <span className="cashier-lalamove-label-full">{t(status === "COMPLETED" ? "cashier.lalamove.delivery_details" : "cashier.lalamove.tracking")}</span>
            <span className="cashier-lalamove-label-short" aria-hidden="true">ติดตาม</span>
          </a> : <button className="btn btn-warning btn-sm" type="button" disabled
            title="ยังไม่มีลิงก์ติดตามจาก Lalamove" aria-label="ยังไม่มีลิงก์ติดตามจาก Lalamove">
            <i className="bi bi-geo-alt app-icon" aria-hidden="true" />
            <span className="cashier-lalamove-label-full">{t("cashier.lalamove.tracking")}</span>
            <span className="cashier-lalamove-label-short" aria-hidden="true">ติดตาม</span>
          </button>}
          {lalamoveCanRetry(order) ? <button className="btn btn-primary btn-sm cashier-lalamove-update-action" type="button" disabled={busy}
            aria-label={t("cashier.lalamove.retry")} title={t("cashier.lalamove.retry")} onClick={() => onQuote(order)}>
            <i className="bi bi-arrow-clockwise app-icon" aria-hidden="true" />
            <span className="cashier-lalamove-label-full">{t("cashier.lalamove.retry")}</span>
            <span className="cashier-lalamove-label-short" aria-hidden="true">เช็คราคา</span>
          </button> : <button className="btn btn-primary btn-sm cashier-lalamove-update-action" type="button"
            disabled={busy || lalamoveDispatchFinished(order)}
            aria-label={t("cashier.lalamove.refresh")} title={t("cashier.lalamove.refresh")}
            onClick={() => onRefresh(order)}>
            <i className="bi bi-arrow-clockwise app-icon" aria-hidden="true" />
            <span className="cashier-lalamove-label-full">{t("cashier.lalamove.refresh")}</span>
            <span className="cashier-lalamove-label-short" aria-hidden="true">อัปเดท</span>
          </button>}
        </div>
      </div>
    </CashierLalamoveFieldset>;
  }

  if (order.lalamoveDispatchStatus === "cod_manual_arrangement_required") {
    return <CashierLalamoveFieldset t={t} tone="warning">
      {codLine}
      <div style={{fontSize:12,lineHeight:1.6,marginTop:5}}>กรุณาประสานกับ Lalamove เพื่อยืนยันยอดเก็บเงินและบัญชีรับเงินของร้านก่อนจัดส่ง ระบบยังไม่รองรับการเรียกรถ COD อัตโนมัติ และยังไม่ได้ยืนยันการชำระเงิน</div>
    </CashierLalamoveFieldset>;
  }
  if (isLalamoveCod(order)) {
    return <CashierLalamoveFieldset t={t} tone="warning">
      {codLine}
      <div role="status" className="menu-category" style={{ marginTop: 5 }}>
        COD ยังไม่ได้เปิดใช้งาน กรุณาตรวจสอบบัญชีรับเงินและประสาน Lalamove ก่อนดำเนินการ
      </div>
    </CashierLalamoveFieldset>;
  }
  if (!lalamoveDispatchReady(order)) {
    return <CashierLalamoveFieldset t={t}>
      <div className="menu-category" style={{ marginTop: 4 }}>{t(isLalamoveCod(order) ? "cashier.lalamove.waiting_ready_cod" : "cashier.lalamove.waiting_ready")}</div>
    </CashierLalamoveFieldset>;
  }

  const quote = order.lalamoveDispatchQuote || {};
  const quoteFee = Number(quote.fee ?? order.lalamoveDispatchFee);
  const difference = Math.max(0, Number(order.lalamoveDispatchPriceDifference || 0));
  const hasQuote = Boolean(String(quote.quotationId || "")) && Number.isFinite(quoteFee);
  if (!hasQuote) return <CashierLalamoveFieldset t={t}>
    {codLine}
    <div className="order-actions cashier-lalamove-quote-actions" style={{ marginTop: 8 }}><button className="btn btn-warning" type="button" disabled={busy} onClick={() => onQuote(order)}><i className="bi bi-search app-icon"></i><span>{t("cashier.lalamove.quote_latest")}</span></button></div>
  </CashierLalamoveFieldset>;

  const checkoutFee = Number(order.deliveryBaseFee || 0);
  const lower = quoteFee < checkoutFee - .009;
  return <CashierLalamoveFieldset t={t} tone="success">
    {codLine}
    <div style={{ marginTop: 5 }}>{t("cashier.lalamove.quote_summary", { checkout: money(checkoutFee), current: money(quoteFee) })}</div>
    <div className="menu-category" style={{ marginTop: 5, ...(difference > .009 ? { color: "#9a3412" } : {}) }}>
      {difference > .009 ? t("cashier.lalamove.difference_warning", { amount: money(difference) }) : lower ? t("cashier.lalamove.lower_fee", { amount: money(checkoutFee - quoteFee) }) : t("cashier.lalamove.no_difference")}
    </div>
    <div className="order-actions cashier-lalamove-quote-actions" style={{ marginTop: 8 }}>
      <button className="btn btn-warning" type="button" disabled={busy} onClick={() => onQuote(order)}><i className="bi bi-search app-icon"></i><span>{t("cashier.lalamove.requote")}</span></button>
      <button className="btn btn-primary" type="button" disabled={busy} onClick={() => onPlace(order, quoteFee)}><i className="bi bi-check-circle app-icon"></i><span>{t(difference > .009 ? "cashier.lalamove.approve_and_call" : "cashier.lalamove.call")}</span></button>
    </div>
  </CashierLalamoveFieldset>;
}

// Keep the destructive whole-order action on the opposite edge from the
// frequently-used cashier actions, on desktop AND on narrow phone screens.
function CashierSafeOrderActions({ order, t, busy, actions, children, placingLalamove = false }) {
  const hideCancel = hideCashierWholeOrderCancel(order, placingLalamove);
  return <div className="order-actions cashier-safe-order-actions" style={{ marginTop: 12 }}>
    {!hideCancel ? <button className="btn btn-danger cashier-cancel-order-action" type="button"
      data-cancel-order={order.id} disabled={busy} onClick={() => actions.cancelOrder(order)}>
      <i className="bi bi-x-circle app-icon" aria-hidden="true" />
      <span>{t("cashier.actions.cancel_all")}</span>
    </button> : null}
    <div className="cashier-primary-order-actions">{children}</div>
  </div>;
}

function DeliveryCard({ order, t, money, formatTime, slipUrl, busy, busyKey, actions, onShareDriver, storeLocation }) {
  const selfDelivery = isSelfDeliveryOrder(order);
  const driverMapsUrl = selfDelivery ? deliveryDriverMapsUrl(order, storeLocation) : "";
  return <article className="card order-card cashier-delivery-order-card" data-telegram-order-id={order.id}>
    <DeliveryOrderHeading order={order} t={t} date={formatTime(displayTime(order))} status={statusLabel(order,t)} />
    {order.paymentStatus !== "paid" ? <p className="delivery-staff-payment-detail"><span className="badge warning">{(qrLateSlipReview(order) || (order.bankTransferReviewFlow === "notification_first" && order.bankSlipRecheck === "requested" && !order.companionKitchenRelease)) ? <i className="bi bi-exclamation-triangle-fill app-icon" aria-hidden="true" /> : null}{paymentLabel(order,t)}</span></p> : order.status==="served" ? <p className="delivery-staff-payment-detail">{paymentLabel(order,t)}</p> : null}
    <p><strong>{t("cashier.delivery.phone")}</strong> {order.recipientPhone || "-"}<br />
      <strong>{t("cashier.delivery.address")}</strong> {order.deliveryAddress || "-"}
    </p>
    {selfDelivery ? <div className="cashier-driver-panel" data-self-delivery-driver-share>
      <div className="cashier-driver-heading"><i className="bi bi-geo-alt app-icon" aria-hidden="true"></i><strong>{t("cashier.delivery.driver_location_title")}</strong></div>
      <div className="cashier-driver-actions">
        {driverMapsUrl ? <a className="btn btn-sm" href={driverMapsUrl} target="_blank" rel="noopener noreferrer" data-driver-maps-link><i className="bi bi-map app-icon" aria-hidden="true"></i><span>{t("cashier.delivery.driver_open_maps")}</span></a> : null}
        <button className="btn btn-primary btn-sm" type="button" disabled={!driverMapsUrl} data-driver-share-button onClick={() => onShareDriver(order)}><i className="bi bi-share app-icon" aria-hidden="true"></i><span>{t("cashier.delivery.driver_share")}</span></button>
      </div>
      <small className="menu-category">{t(driverMapsUrl ? "cashier.delivery.driver_verify_pin" : !storeLocation ? "cashier.delivery.driver_missing_store_location" : "cashier.delivery.driver_missing_coordinates")}</small>
    </div> : null}
    <ItemRows order={order} t={t} money={money} />
    <OrderNote order={order} t={t} />
    <div className="card cashier-delivery-fee-summary" style={{ marginTop: 10, padding: "10px 12px", boxShadow: "none", background: "#f8fbf9" }}>
      <div className="receipt-row"><span>{t("kitchen.order.delivery_zone")}</span><strong>{order.deliveryZoneLabel || "-"}</strong></div>
      <div className="receipt-row"><span>{t("cashier.bill_preview.subtotal")}</span><strong>{money(order.subtotalAmount ?? (Number(order.totalAmount || 0) - Number(order.deliveryFee || 0)))} {t("cashier.common.baht")}</strong></div>
      <div className="receipt-row"><span>{t("cashier.bill_preview.delivery_fee")}</span><strong>{money(order.deliveryFee || 0)} {t("cashier.common.baht")}</strong></div>
      <div className="receipt-row delivery-before-discount-total"><span>ยอดรวมก่อนส่วนลด</span><strong data-cashier-before-discount-total>{money(deliveryReceiptTotals(order).beforeDiscount)} {t("cashier.common.baht")}</strong></div>
      {Number(order.deliveryPromotionDiscount || 0)>0 ? <div className="receipt-row delivery-promotion-discount-row" id="cashierDeliveryPromotionDiscount"><span>ส่วนลดค่าจัดส่ง</span><strong>−{money(order.deliveryPromotionDiscount)} {t("cashier.common.baht")}</strong></div> : null}
    </div>
    <div className="order-head" style={{ marginTop: 10 }}><strong>{t("cashier.delivery.net_total")}</strong><strong className="price"><RevisedOrderNet order={order} current={order.totalAmount} money={money} unit={t("cashier.common.baht")} /></strong></div>
    <LalamoveDispatch order={order} t={t} money={money} busy={busy} onQuote={actions.quote} onPlace={actions.place} onRefresh={actions.refresh} onCancel={actions.cancelLalamove} />
    {actions.canRejectLateSlip(order) && <section className="cashier-bank-review-card cashier-bank-transfer-review" role="alert">
      <strong className="cashier-bank-review-title"><i className="bi bi-exclamation-triangle" aria-hidden="true" /> ยอดโอนไม่ตรงเงื่อนไขอัตโนมัติ</strong>
      <p>ตรวจสลิปและยอดเงินเข้าบัญชีจริง รวมถึงวันเวลาและบัญชีผู้รับ ก่อนยืนยันหรือยกเลิกคำสั่งซื้อ</p>
      <div className="cashier-bank-review-actions">
        <button className="btn btn-primary" type="button" disabled={busy} data-bank-cashier-approve={order.id} onClick={()=>actions.approveLateSlip(order)}><i className="bi bi-check-circle app-icon" aria-hidden="true"/><span>ยืนยันรับเงิน · ส่งครัว</span></button>
        <button className="btn btn-danger" type="button" disabled={busy} data-bank-cashier-reject={order.id} data-reject-late-slip={order.id}
          onClick={()=>actions.rejectLateSlip(order)}><i className="bi bi-x-circle app-icon" aria-hidden="true"/><span>ไม่อนุมัติ · ยกเลิกออเดอร์</span></button>
      </div>
    </section>}
      {actions.canBankReconcile(order) &&
       order.paymentStatus === "pending_verification" &&
       order.companionKitchenRelease?.status === "admitted_unverified" &&
       ["pending","accepted","cooking","ready"].includes(order.status)
        ? <section className="cashier-bank-review-card cashier-bank-alert-reconciliation" role="status">
            <strong className="cashier-bank-review-title"><i className="bi bi-shield-check" aria-hidden="true" /> ยอด Android/LINE ตรงเงื่อนไข</strong>
            <p>ยังไม่ได้ยืนยันรับเงินจริงจากธนาคาร กรุณาตรวจรายการเงินเข้าบัญชีของร้านด้วยตนเองก่อนยืนยันชำระเงิน การกดปุ่มนี้ไม่ส่งเข้าครัวซ้ำ</p>
            <div className="cashier-bank-review-actions">
              <button type="button" className="btn btn-primary" disabled={busy}
                data-bank-cashier-reconcile={order.id} onClick={()=>actions.bankReconcile(order)}>
                <i className="bi bi-patch-check app-icon" aria-hidden="true"></i>
                <span>ยืนยันชำระแล้ว</span>
              </button>
            </div>
          </section> : null}
    <CashierSafeOrderActions order={order} t={t} busy={busy} actions={actions} placingLalamove={busyKey === ("ll-place:" + order.id)}>
      <a className="btn btn-dark" href={cashierRoute(`/receipt/?order=${encodeURIComponent(order.id)}`)} target="_blank" rel="noopener noreferrer"><i className="bi bi-printer app-icon"></i><span>{t("cashier.common.print")}</span></a>
      <button className="btn btn-warning cashier-view-bill-action" type="button" aria-label={t("cashier.bill_preview.view")} onClick={() => actions.viewBill(order, slipUrl)}><i className="bi bi-eye app-icon" aria-hidden="true"></i><span>{t("cashier.bill_preview.view")}</span></button>
      {order.paymentStatus !== "paid" && !isLalamoveCod(order) &&
        !(order.orderType === "delivery" && order.paymentMethod === "promptpay") &&
        order.slipCheckStatus !== "matched" ? <button className="btn btn-primary cashier-payment-action" type="button" disabled={busy} onClick={() => actions.pay(order)}><i className="bi bi-cash-coin app-icon" aria-hidden="true"></i><span>{t("cashier.payment.receive")}</span></button> : null}
      {lalamoveCodAwaitingSettlement(order) ? <span className="badge warning" role="status" data-cod-unreconciled={order.id}>{t("cashier.lalamove.cod_waiting_settlement")}</span> : null}
    </CashierSafeOrderActions>
  </article>;
}

function TakeawayCard({ order, t, money, formatTime, busy, actions }) {
  const paid = order.paymentStatus === "paid";
  const ready = order.status === "ready" || order.pickupStatus === "called";
  return <article className="card order-card">
    <div className="order-head"><QueueHeading order={order} title="Take Away" t={t} formatTime={formatTime} /><span className={"badge" + (order.pickupStatus === "called" ? " warning" : "")}>{order.pickupStatus === "called" ? t("cashier.takeaway.queue_called") : statusLabel(order, t)}</span></div>
    <p><strong>{t("cashier.takeaway.customer")}</strong> {order.customerName || "-"}<br /><strong>{t("cashier.takeaway.phone")}</strong> {order.customerPhone || "-"}<br /><span className={"badge" + (paid ? "" : " warning")}>{paid ? t("cashier.payment.paid") : t("cashier.payment.waiting")}</span></p>
    <ItemRows order={order} t={t} money={money} /><OrderNote order={order} t={t} />
    <div className="order-head" style={{ marginTop: 10 }}><strong>{t("cashier.takeaway.net_total")}</strong><strong className="price"><RevisedOrderNet order={order} current={order.totalAmount} money={money} unit={t("cashier.common.baht")} /></strong></div>
    <CashierSafeOrderActions order={order} t={t} busy={busy} actions={actions}>
      <a className="btn btn-dark" href={cashierRoute(`/receipt/?order=${encodeURIComponent(order.id)}`)} target="_blank" rel="noopener noreferrer"><i className="bi bi-printer app-icon"></i><span>{t("cashier.common.print")}</span></a>
      <button className="btn btn-warning cashier-view-bill-action" type="button" onClick={() => actions.viewBill(order)}><i className="bi bi-eye app-icon" aria-hidden="true"></i><span>{t("cashier.bill_preview.view")}</span></button>
      {!paid ? <button className="btn btn-primary cashier-payment-action" type="button" disabled={busy} onClick={() => actions.pay(order)}><i className="bi bi-cash-coin app-icon" aria-hidden="true"></i><span>{t("cashier.payment.receive")}</span></button> : null}
      {ready && order.pickupStatus !== "called" ? <button className="btn btn-warning" type="button" disabled={busy} onClick={() => actions.callPickup(order)}><i className="bi bi-receipt app-icon"></i><span>{t("cashier.actions.call_pickup")}</span></button> : null}
      {paidTakeawayAwaitingHandover(order) ? <button className="btn cashier-pickup-done-action" type="button" disabled={busy} onClick={() => actions.pickupDone(order)}><i className="bi bi-check-circle app-icon"></i><span>{t("cashier.actions.handed_over")}</span></button> : null}
    </CashierSafeOrderActions>
  </article>;
}

function walkInTableUnavailable(table, order, active) {
  const code = String(table?.code || table?.id || "").trim().toUpperCase();
  if (!code || table?.active === false) return true;
  const ownerId = String(table?.walkInOrderId || "");
  const ownedByCurrent = ownerId && ownerId === String(order?.id || "");
  if (String(table?.orderToken || "").trim()) return true;
  if (String(table?.status || "").toLowerCase() === "occupied" && !ownedByCurrent) return true;
  return active.some(row => isWalkIn(row)
    && row?.serviceType === "dine_in"
    && String(row?.id || "") !== String(order?.id || "")
    && String(row?.tableCode || "").trim().toUpperCase() === code);
}

function WalkInCard({ order, tables, active, t, money, formatTime, busy, actions }) {
  const dineIn = order.serviceType === "dine_in";
  const [tableCode, setTableCode] = useState(String(order.tableCode || ""));
  useEffect(() => setTableCode(String(order.tableCode || "")), [order.id, order.tableCode]);
  const title = t(dineIn ? "quick_order.cashier.dine_in_title" : "quick_order.cashier.takeaway_title");
  const tableText = order.tableCode ? t("quick_order.cashier.table", { table: order.tableCode }) : t("quick_order.cashier.table_unassigned");
  return <article className="card order-card walkin-order-card">
    <div className="order-head"><QueueHeading order={order} title={title} t={t} formatTime={formatTime} /><span className={"badge"+(order.paymentStatus !== "paid" ? " warning" : "")}>{t(order.paymentStatus === "paid" ? "quick_order.cashier.paid" : "quick_order.deferred.unpaid")}</span></div>
    <p><strong>{dineIn ? tableText : t("quick_order.service.takeaway")}</strong>{order.customerName ? <><br />{order.customerName}</> : null}</p>
    <ItemRows order={order} t={t} money={money} /><OrderNote order={order} t={t} />
    {dineIn ? <div className="field" style={{ marginTop: 10 }}>
      <label>{t("quick_order.table.label")}</label>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select className="input" data-walkin-table-select={order.id} style={{ minWidth: 180, flex: 1 }} value={tableCode} disabled={busy} onChange={e => setTableCode(e.target.value)}>
          <option value="">{t("quick_order.table.select_placeholder")}</option>
          {[...tables].filter(table => table.active !== false).sort((a,b) => String(a.code || "").localeCompare(String(b.code || ""), undefined, { numeric: true })).map(table => {
            const value = String(table.code || table.id || "");
            const unavailable = walkInTableUnavailable(table, order, active);
            return <option value={value} disabled={unavailable} key={table.id}>{String(table.name || table.code || table.id || "")}{unavailable ? ` — ${t("quick_order.table.unavailable")}` : ""}</option>;
          })}
        </select>
        <button className="btn btn-sm" type="button" disabled={busy} onClick={() => actions.assignWalkIn(order, tableCode)}><i className="bi bi-check-circle app-icon"></i><span>{t("quick_order.cashier.assign_table")}</span></button>
      </div>
    </div> : null}
    <div className="order-head" style={{ marginTop: 12 }}><strong>{t("cashier.table.total")}</strong><strong className="price"><RevisedOrderNet order={order} current={order.totalAmount} money={money} unit={t("cashier.common.baht")} /></strong></div>
    <CashierSafeOrderActions order={order} t={t} busy={busy} actions={actions}>
      <a className="btn btn-dark" href={cashierRoute(`/receipt/?order=${encodeURIComponent(order.id)}`)} target="_blank" rel="noopener noreferrer"><i className="bi bi-printer app-icon"></i><span>{t("cashier.common.print")}</span></a>
      <button className="btn btn-warning cashier-view-bill-action" type="button" onClick={() => actions.viewBill(order)}><i className="bi bi-eye app-icon" aria-hidden="true"></i><span>{t("cashier.bill_preview.view")}</span></button>
      {order.paymentStatus === "unpaid" && order.paymentTiming === "after" ? <>
        <a className="btn btn-sm" data-walkin-add-items={order.id} href={cashierRoute("/quick-order?appendTo="+encodeURIComponent(order.id))}><i className="bi bi-plus-circle app-icon" aria-hidden="true"></i><span>{t("quick_order.deferred.add_items")}</span></a>
        <button className="btn btn-primary cashier-payment-action" type="button" disabled={busy || order.status !== "served"} data-walkin-pay={order.id} onClick={() => actions.pay(order)}><i className="bi bi-cash-coin app-icon" aria-hidden="true"></i><span>{t(order.status === "served" ? "quick_order.deferred.pay_and_close" : "quick_order.deferred.waiting_kitchen")}</span></button>
      </> : null}
    </CashierSafeOrderActions>
  </article>;
}

function TableBillCard({ group, t, money, formatTime, busy, actions }) {
  const sorted = [...group].sort((a,b) => Number(a.roundNumber || 0) - Number(b.roundNumber || 0));
  const first = sorted[0];
  const total = sorted.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
  const unpaid = sorted.filter(order => order.paymentStatus !== "paid");
  const servedCount = sorted.filter(isServed).length;
  const ids = sorted.map(order => order.id).join(",");
  return <article className="card order-card">
    <div className="order-head">
      <QueueHeading order={first} title={t("cashier.table.title", { table: first.tableCode })} t={t} formatTime={() => t("cashier.table.open_rounds_summary", { rounds: sorted.length, served: servedCount })} />
      <span className={"badge" + (unpaid.length ? " warning" : "")}>{t(unpaid.length ? "cashier.table.waiting_payment" : "cashier.table.paid_waiting_served")}</span>
    </div>
    {sorted.map(order => <section className="card" style={{ padding: 12, marginTop: 10, boxShadow: "none", background: "#f8fbf9" }} key={order.id}>
      <div className="order-head"><strong>{t("cashier.table.round", { round: order.roundNumber || 1 })} · {t("cashier_documents.receipt.bill_number")} {order.billNo || "-"}</strong><small>{formatTime(displayTime(order))}</small></div>
      <div className="menu-category">{t("cashier.table.kitchen_status")} {statusLabel(order, t)} • {t(order.paymentStatus === "paid" ? "cashier.payment.paid_short" : "cashier.payment.unpaid")}</div>
      <ItemRows order={order} t={t} money={money} /><OrderNote order={order} t={t} />
      <div className="order-head" style={{ marginTop: 8 }}><span>{t("cashier.table.round_total")}</span><strong><RevisedOrderNet order={order} current={order.totalAmount} money={money} unit={t("cashier.common.baht")} /></strong></div>
      <div className="order-actions" style={{ marginTop: 8 }}><button className="btn btn-danger btn-sm" type="button" disabled={busy} onClick={() => actions.cancelOrder(order)}><i className="bi bi-x-circle app-icon"></i><span>{t("cashier.actions.cancel_all")}</span></button></div>
    </section>)}
    <div className="order-head" style={{ marginTop: 14, paddingTop: 12, borderTop: "2px solid #dfe8e2" }}><strong>{t("cashier.table.total")}</strong><strong className="price"><RevisedOrderNet orders={sorted} current={total} money={money} unit={t("cashier.common.baht")} /></strong></div>
    <div className="order-actions" style={{ marginTop: 12 }}>
      <a className="btn btn-dark" href={cashierRoute(`/receipt/?orders=${encodeURIComponent(ids)}`)} target="_blank" rel="noopener noreferrer"><i className="bi bi-printer app-icon"></i><span>{t("cashier.common.print")}</span></a>
      <button className="btn btn-warning cashier-view-bill-action" type="button" onClick={() => actions.viewBill(sorted)}><i className="bi bi-eye app-icon" aria-hidden="true"></i><span>{t("cashier.bill_preview.view")}</span></button>
      {unpaid.length ? <>
        <button className="btn btn-warning" type="button" disabled={busy} onClick={() => actions.moveTable(sorted)}><i className="bi bi-arrow-left-right app-icon"></i><span>{t("cashier.table_move.button")}</span></button>
        <button className="btn btn-primary cashier-payment-action" type="button" disabled={busy} onClick={() => actions.payTable(sorted)}><i className="bi bi-cash-coin app-icon" aria-hidden="true"></i><span>{t("cashier.payment.receive")}</span></button>
      </> : <button className="btn btn-primary" type="button" disabled><i className="bi bi-check-circle app-icon"></i><span>{t("cashier.payment.paid_short")}</span></button>}
    </div>
  </article>;
}


function CashierBillPreviewModal({ preview, slipUrls, t, money, formatTime, onClose }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useEffect(() => {
    if (!preview) return undefined;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKeyDown = event => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const controls = Array.from(dialogRef.current.querySelectorAll("button:not([disabled]), a[href]"));
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = priorOverflow; document.removeEventListener("keydown", onKeyDown); };
  }, [preview, onClose]);

  if (!preview) return null;
  const rows = Array.isArray(preview.orders) ? preview.orders : [preview.orders];
  const first = rows[0];
  if (!first) return null;
  const total = rows.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
  const ids = rows.map(order => String(order.id || "")).filter(Boolean);
  const previewSlipUrl = preview.slipUrl || first.paymentSlipUrl || slipUrls[first.id] || "";
  const slipReview = cashierSlipReviewSummary(first, t);
  const receiptUrl = cashierRoute(rows.length > 1
    ? "/receipt/?orders=" + encodeURIComponent(ids.join(","))
    : "/receipt/?order=" + encodeURIComponent(ids[0] || ""));
  return (
    <div className="cashier-bill-preview-backdrop" data-ui-layer="modal" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="cashier-bill-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="cashierBillPreviewTitle" ref={dialogRef} tabIndex={-1}>
        <header className="cashier-bill-preview-head">
          <div>
            <h2 id="cashierBillPreviewTitle"><i className="bi bi-receipt app-icon" aria-hidden="true"></i><span>{t("cashier.bill_preview.title")}</span></h2>
            <p>{t("cashier_documents.receipt.bill_number")}: {first.billNo || "-"}</p>
          </div>
          <button className="cashier-bill-preview-close" type="button" ref={closeRef} onClick={onClose} aria-label={t("cashier.bill_preview.close")}>
            <i className="bi bi-x-lg app-icon" aria-hidden="true"></i>
          </button>
        </header>
        <div className="cashier-bill-preview-body">
          <div className="cashier-bill-preview-meta">
            <span className="badge">{statusLabel(first, t)}</span>
            <span className={"badge" + (first.paymentStatus === "paid" ? "" : " warning")}>{paymentLabel(first, t)}</span>
            <small>{formatTime(displayTime(first))}</small>
          </div>
          {first.orderType === "delivery" ? (
            <div className="cashier-bill-preview-customer">
              <strong>Delivery: {first.recipientName || t("cashier.delivery.recipient_fallback")}</strong>
              <p><strong>{t("cashier.delivery.phone")}</strong> {first.recipientPhone || "-"}</p>
              <p><strong>{t("cashier.delivery.address")}</strong> {first.deliveryAddress || "-"}{first.paymentCorrectionCODRequestStatus === "awaiting_bank_reconciliation" ? " • ลูกค้าขอเปลี่ยนเป็น COD — รอตรวจสอบยอดธนาคารเดิม ยังไม่เปลี่ยนเป็นเก็บเงินปลายทาง" : ""}</p>
            </div>
          ) : first.orderType === "takeaway" ? (
            <div className="cashier-bill-preview-customer"><strong>Take Away</strong><p>{first.customerName || "-"} · {first.customerPhone || "-"}</p></div>
          ) : first.orderType === "walkin" ? (
            <div className="cashier-bill-preview-customer"><strong>{t(first.serviceType === "dine_in" ? "quick_order.cashier.dine_in_title" : "quick_order.cashier.takeaway_title")}</strong><p>{first.tableCode || first.customerName || "-"}</p></div>
          ) : (
            <div className="cashier-bill-preview-customer"><strong>{t("cashier.table.title", { table: first.tableCode || "-" })}</strong></div>
          )}
          <div className="cashier-bill-preview-order-list">
            {rows.map(order => (
              <section className="cashier-bill-preview-round" key={order.id}>
                {rows.length > 1 ? <h3>{t("cashier.table.round", { round: order.roundNumber || 1 })} · {t("cashier_documents.receipt.bill_number")} {order.billNo || "-"}</h3> : null}
                <ItemRows order={order} t={t} money={money} />
                <OrderNote order={order} t={t} />
                {rows.length > 1 ? <div className="cashier-bill-preview-round-total"><span>{t("cashier.table.round_total")}</span><strong><RevisedOrderNet order={order} current={order.totalAmount} money={money} unit={t("cashier.common.baht")} /></strong></div> : null}
              </section>
            ))}
          </div>
          {rows.length === 1 && first.orderType === "delivery" ? (
            <div className="cashier-bill-preview-totals">
              <div><span>{t("cashier.bill_preview.subtotal")}</span><strong>{money(first.subtotalAmount ?? Math.max(0, Number(first.totalAmount || 0) - Number(first.deliveryFee || 0)))} {t("cashier.common.baht")}</strong></div>
              <div><span>{t("cashier.bill_preview.delivery_fee")}</span><strong>{money(first.deliveryFee || 0)} {t("cashier.common.baht")}</strong></div>
              <div className="delivery-before-discount-total"><span>ยอดรวมก่อนส่วนลด</span><strong data-cashier-preview-before-discount-total>{money(deliveryReceiptTotals(first).beforeDiscount)} {t("cashier.common.baht")}</strong></div>
              {Number(first.deliveryPromotionDiscount || 0)>0 ? <div className="delivery-promotion-discount-row"><span>ส่วนลดค่าจัดส่งตามยอดอาหาร</span><strong>−{money(first.deliveryPromotionDiscount)} {t("cashier.common.baht")}</strong></div> : null}
            </div>
          ) : null}
          <div className="cashier-bill-preview-grand-total"><strong>{first.orderType === "delivery" || first.orderType === "takeaway" || isWalkIn(first) ? t("cashier.bill_preview.net_total") : t("cashier.table.total")}</strong><strong><RevisedOrderNet orders={rows} current={total} money={money} unit={t("cashier.common.baht")} /></strong></div>
          {first.orderType === "delivery" && (previewSlipUrl || first.paymentSlipPath) ? (
            <div className="cashier-bill-preview-slip" data-cashier-slip-evidence
              style={{display:"grid",gap:14,padding:"16px 14px",marginTop:18,
                border:"1px solid #e0e9e3",borderRadius:14,background:"#fbfdfc"}}>
              <h3 style={{margin:0,display:"flex",alignItems:"center",gap:9}}>
                <i className="bi bi-file-earmark-image app-icon" aria-hidden="true"></i>
                <span>{t("cashier.bill_preview.slip")}</span>
              </h3>
              {slipReview ? (
                <div data-cashier-slip-review-reason role="status" style={{
                  margin: 0, padding: "12px 14px", borderRadius: 12,
                  border: "1px solid #e9d5a2", background: "#fff9eb",
                  color: "#5d420d", lineHeight: 1.45, overflowWrap: "anywhere",
                }}>
                  <strong style={{display:"block",fontSize:".92rem"}}>{slipReview.text}</strong>
                  {slipReview.rejected
                    ? <p style={{margin:"6px 0 0",fontSize:".83rem"}}>{t("cashier.payment.slip_rejected_no_manual")}</p>
                    : <p style={{margin:"6px 0 0",fontSize:".83rem"}}>
                        ตรวจสอบรายการเงินเข้าและหลักฐานที่ลูกค้าแนบก่อนยืนยันรับชำระ
                      </p>}
                </div>
              ) : null}
              {previewSlipUrl ? <a data-cashier-open-slip className="btn btn-outline-secondary"
                style={{justifySelf:"start",display:"inline-flex",gap:8,alignItems:"center",
                  borderRadius:10,margin:"2px 0 4px",padding:"10px 14px"}}
                href={previewSlipUrl} target="_blank" rel="noopener noreferrer">
                <i className="bi bi-box-arrow-up-right app-icon" aria-hidden="true" /> เปิดสลิปที่ลูกค้าแนบ
              </a> : null}
              {previewSlipUrl
                ? <div className="cashier-bill-preview-slip-image" data-cashier-slip-image
                    style={{display:"flex",justifyContent:"center",alignItems:"flex-start",
                      background:"#f1f5f2",borderRadius:12,padding:12,marginTop:2,overflow:"hidden"}}>
                    <img src={previewSlipUrl} loading="lazy" alt={t("cashier.bill_preview.slip")}
                      style={{display:"block",width:"auto",maxWidth:"100%",height:"auto",
                        maxHeight:"min(64vh,650px)",objectFit:"contain",borderRadius:9}} />
                  </div>
                : <p className="menu-category">{t("cashier.payment.loading_slip")}</p>}
            </div>
          ) : null}
        </div>
        <footer className="cashier-bill-preview-footer">
          <button className="btn" type="button" onClick={onClose}><i className="bi bi-x-circle app-icon" aria-hidden="true"></i><span>{t("cashier.bill_preview.close")}</span></button>
          <a className="btn btn-dark" href={receiptUrl} target="_blank" rel="noopener noreferrer"><i className="bi bi-printer app-icon" aria-hidden="true"></i><span>{t("cashier.common.print")}</span></a>
        </footer>
      </section>
    </div>
  );
}

function TableMoveDialog({ value, tables, fromCode, busy, t, onClose, onConfirm }) {
  if (!value) return null;
  return <div className="sweet-dialog-backdrop show">
    <div className="sweet-dialog" role="dialog" aria-modal="true">
      <div className="sweet-dialog-icon warning"><i className="bi bi-arrow-left-right app-icon"></i></div>
      <h2 className="sweet-dialog-title">{t("cashier.table_move.dialog_title")}</h2>
      <p className="sweet-dialog-message">{t("cashier.table_move.dialog_message", { table: fromCode })}</p>
      <select id="moveTableTarget" className="input" value={value.targetId} disabled={busy} onChange={e => value.setTargetId(e.target.value)}>
        {tables.map(table => <option value={table.id} key={table.id}>{table.name || t("cashier.table_move.table_fallback", { table: table.code || table.id })}</option>)}
      </select>
      <div className="sweet-dialog-actions has-cancel" style={{ marginTop: 18 }}>
        <button className="sweet-dialog-button sweet-dialog-cancel" type="button" disabled={busy} onClick={onClose}>{t("cashier.common.cancel")}</button>
        <button className="sweet-dialog-button sweet-dialog-confirm" type="button" disabled={busy || !value.targetId} onClick={onConfirm}>{t("cashier.table_move.confirm_selection")}</button>
      </div>
    </div>
  </div>;
}

function TakeawayQrModal({ open, url, t, onClose, onCopy }) {
  if (!open) return null;
  const src = qrDataUrl(url, { size: 260, margin: 4 });
  return <div id="takeawayQrModal">
    <div className="takeaway-qr-backdrop" data-close-takeaway-qr onClick={onClose}></div>
    <section className="takeaway-qr-card" role="dialog" aria-modal="true" aria-labelledby="takeawayQrTitle">
      <button className="takeaway-qr-close" type="button" data-close-takeaway-qr aria-label={t("cashier.takeaway_tools.close")} onClick={onClose}><i className="bi bi-x-lg app-icon"></i></button>
      <h2 id="takeawayQrTitle">{t("cashier.takeaway_tools.qr_title")}</h2>
      <p>{t("cashier.takeaway_tools.qr_help")}</p>
      <img src={src} alt={t("cashier.takeaway_tools.qr_alt")} />
      <input value={url} readOnly aria-label={t("cashier.takeaway_tools.link_aria")} />
      <div className="order-actions">
        <button className="btn btn-warning" type="button" id="copyTakeawayQrUrl" onClick={onCopy}><i className="bi bi-clipboard app-icon"></i><span>{t("cashier.takeaway_tools.copy_link")}</span></button>
        <a className="btn btn-primary" href={url} target="_blank" rel="noopener noreferrer"><i className="bi bi-box-arrow-up-right app-icon"></i><span>{t("cashier.takeaway_tools.open_page")}</span></a>
      </div>
    </section>
  </div>;
}

function lalamoveErrorText(error, t, money) {
  const code = String(error?.message || error?.code || "").replace(/^FirebaseError:\s*/i, "");
  const provider = String(error?.serverResponse?.providerError || "");
  if (code.includes("LALAMOVE_PRICE_DIFFERENCE_APPROVAL_REQUIRED")) return t("cashier.lalamove.price_changed");
  if (code.includes("LALAMOVE_ORDER_NOT_READY")) return t("cashier.lalamove.not_ready_error");
  if (code.includes("LALAMOVE_ACCOUNT_NOT_READY")) return t("cashier.lalamove.account_not_ready");
  if (code.includes("FOD_WALLET_INSUFFICIENT_BALANCE")) return t("cashier.lalamove.fod_wallet_insufficient", {
    balance: money(error?.serverResponse?.walletBalance || 0),
    required: money(error?.serverResponse?.requiredAmount || 0),
  });
  if (code.includes("FOD_WALLET_STORAGE_MISSING")) return t("cashier.lalamove.fod_wallet_storage_missing");
  if (code.includes("FOD_WALLET_BUSY")) return t("cashier.lalamove.fod_wallet_busy");
  if (code.includes("LALAMOVE_SENDER_CONTACT_REQUIRED")) return t("cashier.lalamove.sender_contact_required");
  if (code.includes("LALAMOVE_RECIPIENT_CONTACT_REQUIRED")) return t("cashier.lalamove.recipient_contact_required");
  if (code.includes("LALAMOVE_ORDER_CANCEL_FORBIDDEN") || /ERR_CANCELLATION_FORBIDDEN/i.test(provider)) return t("cashier.lalamove.cancel_forbidden");
  if (code.includes("LALAMOVE_ORDER_CANCEL_FAILED")) return t("cashier.lalamove.cancel_failed");
  if (/ERR_OUT_OF_SERVICE_AREA/i.test(provider)) return t("cashier.lalamove.out_of_service_area");
  if (/ERR_INVALID_QUOTATION_ID/i.test(provider)) return t("cashier.lalamove.quotation_expired");
  if (/ERR_INSUFFICIENT_CREDIT/i.test(provider)) return t("cashier.lalamove.insufficient_credit");
  if (/ERR_INVALID_FIELD|ERR_REQUIRED_FIELD|ERR_MISSING_FIELD/i.test(provider)) return t("cashier.lalamove.provider_payload_invalid");
  if (/ERR_RATE_LIMIT_EXCEEDED/i.test(provider) || error?.code === "RESOURCE_EXHAUSTED") return t("cashier.lalamove.rate_limited");
  return t("cashier.lalamove.generic_error", { code: provider || code || "UNKNOWN" });
}

export function CashierPage() {
  const authState = useAuth();
  const tenantState = useTenant();
  const { profile } = authState;
  const { tenant } = tenantState;
  const { t, formatNumber, formatDate: formatI18nDate } = useI18n();
  const stylesReady = useParityPage({
    title: t("cashier.meta.title"),
    bodyClass: "order-delivery-workspace cashier-page",
    styles: [
      "app.css", "icons.css", "sweet-dialog.css", "cashier-refresh.css",
      "order-delivery-workspace-theme.css", "page-ready-state.css",
    ],
  });

  const [orders, setOrders] = useState([]);
  const [ordersSynced, setOrdersSynced] = useState(false);
  const [storeLocation, setStoreLocation] = useState(null);
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [slipUrls, setSlipUrls] = useState({});
  const [takeawayQrOpen, setTakeawayQrOpen] = useState(false);
  const [billPreview, setBillPreview] = useState(null);
  const billPreviewTriggerRef = useRef(null);
  const [moveGroup, setMoveGroup] = useState(null);
  const [moveTargetId, setMoveTargetId] = useState("");
  const refreshAt = useRef(new Map());
  const allowedRole = ["owner", "admin", "manager", "cashier"].includes(profile?.role);
  useLalamoveAutoRefresh(tenant?.id, orders, allowedRole && ordersSynced);

  const money = value => formatNumber(Number(value || 0), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formatTime = value => {
    const date = valueToDate(value);
    if (!date) return "-";
    return formatI18nDate(date, {
      calendar: "gregory",
      timeZone: "Asia/Bangkok",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }) || "-";
  };
  const normalizedOrders = useMemo(() => normalizeCashierOrders(orders), [orders]);
  const active = useMemo(() => activeOrders(normalizedOrders, tables), [normalizedOrders, tables]);
  useEffect(() => {
    if (!tenant?.id || !allowedRole) {
      setStoreLocation(null);
      return undefined;
    }
    let active = true;
    setStoreLocation(null);
    getOperationalStoreSettings(tenant.id).then(settings => {
      if (!active) return;
      setStoreLocation(validDeliveryLocation({
        latitude: settings.storeLatitude,
        longitude: settings.storeLongitude,
      }));
    }).catch(error => {
      console.warn("CASHIER_STORE_ORIGIN_READ_FAILED", error);
      if (active) setStoreLocation(null);
    });
    return () => { active = false; };
  }, [tenant?.id, allowedRole]);

  const takeawayUrl = tenant?.slug
    ? new URL(`/s/${encodeURIComponent(tenant.slug)}/takeaway/`, location.origin).toString()
    : "";

  // Source P3.1: page opening NEVER repairs financial/table state.
  // The bounded provider status fallback remains in useLalamoveAutoRefresh.
  useEffect(() => {
    if (!tenant?.id || !allowedRole) return undefined;
    let alive = true;
    let ready = false;
    setLoading(true);
    setLoadError("");
    setOrdersSynced(false);

    // Laravel MASTER opens Cashier from the realtime orders subscription.
    // Do not block the whole page on the heavier operational snapshot
    // (settings + menus + tables + orders + held bills).
    const markReady = () => {
      if (!alive || ready) return;
      ready = true;
      setLoading(false);
    };

    const watchdog = window.setTimeout(() => {
      if (!alive || ready) return;
      console.warn("CASHIER_INITIAL_LOAD_TIMEOUT");
      setLoadError(t("cashier.loading.failed"));
      markReady();
    }, 8000);

    const stopOrders = watchOperationalOrders(tenant.id, rows => {
      if (!alive) return;
      setOrders(rows);
      setOrdersSynced(true);
      setLoadError("");
      markReady();
    }, error => {
      console.error("CASHIER_ORDER_WATCH_FAILED", error);
      if (!alive) return;
      setLoadError(t("cashier.loading.failed"));
      markReady();
    });

    const stopTables = watchOperationalTables(tenant.id, rows => {
      if (alive) setTables(rows);
    }, error => {
      console.error("CASHIER_TABLE_WATCH_FAILED", error);
      if (alive) setLoadError(current => current || t("cashier.loading.failed"));
    });

    return () => {
      alive = false;
      window.clearTimeout(watchdog);
      stopOrders?.();
      stopTables?.();
    };
  }, [tenant?.id, allowedRole, t]);

  useEffect(() => {
    let alive = true;
    const missing = active.filter(order => order.orderType === "delivery"
      && order.paymentSlipPath && !order.paymentSlipUrl && !slipUrls[order.id]);
    if (!missing.length) return undefined;
    Promise.all(missing.map(async order => {
      try {
        const url = await getDownloadURL(storageRef(storage, order.paymentSlipPath));
        return [order.id, url];
      } catch {
        const direct = /^https?:\/\//.test(String(order.paymentSlipPath || "")) ? order.paymentSlipPath : "";
        return [order.id, direct];
      }
    })).then(entries => {
      if (!alive) return;
      setSlipUrls(current => ({ ...current, ...Object.fromEntries(entries.filter(([,url]) => url)) }));
    });
    return () => { alive = false; };
  }, [active, slipUrls]);

  const cards = useMemo(() => {
    const groups = new Map();
    active.filter(isTableOrder).forEach(order => {
      const key = tableGroupKey(order);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(order);
    });
    return [
      ...[...groups.values()].map(group => ({ type: "table", key: tableGroupKey(group[0]), group, order: group[0] })),
      ...active.filter(isWalkIn).map(order => ({ type: "walkin", key: order.id, order })),
      ...active.filter(order => order.orderType === "takeaway").map(order => ({ type: "takeaway", key: order.id, order })),
      ...active.filter(order => order.orderType === "delivery").map(order => ({ type: "delivery", key: order.id, order })),
    ].sort((a,b) => String(b.order.queueDate || "").localeCompare(String(a.order.queueDate || ""))
      || queueSequence(b.order) - queueSequence(a.order)
      || (valueToDate(displayTime(b.order))?.getTime() || 0) - (valueToDate(displayTime(a.order))?.getTime() || 0));
  }, [active]);

  const updateOrder = async (orderId, patch) => {
    const updated = await updateOperationalOrder(tenant.id, orderId, patch);
    setOrders(current => current.map(row => row.id === orderId ? updated : row));
    return updated;
  };
  const openReceiptPrintWindow = () => openReceiptPrintLoading({
    title: t("cashier.loading.payment_review"),
    message: t("cashier.loading.payment_review_help"),
    language: document.documentElement.lang,
  });
  const printOrder = (printWindow, orderId) => {
    updateReceiptPrintLoading(printWindow, {
      title: t("cashier.loading.receipt_preparing"),
      message: t("cashier.loading.receipt_preparing_help"),
    });
    const url = cashierRoute(`/receipt/?order=${encodeURIComponent(orderId)}&autoprint=1`);
    if (printWindow && !printWindow.closed) printWindow.location.replace(url);
    else location.assign(url);
  };
  const printTable = (printWindow, rounds) => {
    updateReceiptPrintLoading(printWindow, {
      title: t("cashier.loading.receipt_preparing"),
      message: t("cashier.loading.receipt_preparing_help"),
    });
    const ids = rounds.map(order => order.id).filter(Boolean).join(",");
    const url = cashierRoute(`/receipt/?orders=${encodeURIComponent(ids)}&autoprint=1`);
    if (printWindow && !printWindow.closed) printWindow.location.replace(url);
    else location.assign(url);
  };
  const closePrintWindow = printWindow => {
    if (printWindow && !printWindow.closed) printWindow.close();
  };

  const deferredSettlementIds = useRef(new Map());
  // Keep the operation ID after an uncertain transport response. Cash receipt
  // retries are idempotent on the canonical server document, not browser state.
  const cashierCashOperationIds = useRef(new Map());
  const lalamovePlacementFlight = useRef(new Set());
  const lalamoveUnknownOutcomes = useRef(new Set());
  const pay = async order => {
    if (!order || busyKey) return;
    if (isWalkIn(order) && order.paymentTiming === "after") {
      if (order.paymentStatus !== "unpaid" || order.status !== "served") {
        showToast(t("quick_order.deferred.waiting_kitchen"), "error"); return;
      }
      const raw = await sweetPrompt(t("quick_order.deferred.pay_and_close"), Number(order.totalAmount || 0).toFixed(2), {
        title: t("quick_order.payment.cash_received"),
        confirmText: t("cashier.common.confirm"),
        cancelText: t("cashier.common.cancel"), type: "warning",
      });
      if (raw === null) return;
      const received = String(raw).trim();
      if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(received)
          || Number(received) < Number(order.totalAmount || 0)) {
        showToast(t("quick_order.payment.insufficient_cash", { amount: money(Math.max(0, Number(order.totalAmount || 0) - Number(received || 0))) }), "error");
        return;
      }
      const operationId = deferredSettlementIds.current.get(order.id) || ("settle-" + crypto.randomUUID());
      deferredSettlementIds.current.set(order.id, operationId);
      const printWindow = openReceiptPrintWindow();
      setBusyKey("pay:" + order.id);
      try {
        const result = await settleUnpaidWalkIn(tenant.id, order.id, operationId, Number(received), Number(order.totalAmount));
        if (result?.item) setOrders(current => current.map(row => row.id === order.id ? result.item : row));
        deferredSettlementIds.current.delete(order.id);
        showToast(t("quick_order.deferred.closed"));
        printOrder(printWindow, order.id);
      } catch (error) {
        closePrintWindow(printWindow);
        console.error("CASHIER_DEFERRED_SETTLEMENT_FAILED", error);
        showToast(t("cashier.toasts.payment_failed") + " (" + String(error?.code || "UNKNOWN") + ")", "error");
      } finally { setBusyKey(""); }
      return;
    }
    // Source COD cash receipts require the restaurant's own delivery to
    // be served/completed. Bank/provider receipts are separate workflows.
    const selfCod=order.orderType==="delivery"&&order.deliveryProvider==="self"&&
      order.paymentMethod==="cod"&&order.deliveryCodAuthorized===true;
    if(selfCod&&!["served","completed"].includes(order.status)){
      showToast("รายการ COD ร้านจัดส่งเอง ต้องส่งมอบอาหารและรับเงินจริงก่อนยืนยันรับชำระ", "error");
      return;
    }
    const eligibleCounter=order.orderType==="takeaway"&&
      ["","cash"].includes(String(order.paymentMethod||"").trim().toLowerCase());
    if ((!eligibleCounter&&!selfCod) ||
        order.paymentStatus !== "unpaid" || order.bankTransferReviewFlow ||
        order.paymentSlipPath || order.slipEvidenceSha256 ||
        order.companionKitchenRelease || order.paymentReviewRequired) {
      showToast("วิธีชำระนี้ต้องตรวจสอบผ่านระบบธนาคาร/ผู้ให้บริการ ไม่สามารถบันทึกเป็นเงินสดได้", "error");
      return;
    }
    const ok = await sweetConfirm(t("cashier.payment.confirm_message"), {
      title:t("cashier.payment.confirm_title"),confirmText:t("cashier.common.confirm"),
      cancelText:t("cashier.common.cancel"),type:"warning",
    });
    if (!ok) return;
    const operationId = cashierCashOperationIds.current.get(order.id) ||
      ("cash-" + crypto.randomUUID());
    cashierCashOperationIds.current.set(order.id,operationId);
    const printWindow = openReceiptPrintWindow();
    setBusyKey("pay:" + order.id);
    try {
      const result = await cashierRecordCashReceipt(tenant.id,[order.id],"order",operationId);
      if (result?.confirmed !== true || !Array.isArray(result.items) ||
          result.items[0]?.paymentStatus !== "paid") throw new Error("CASHIER_CASH_READBACK_UNCONFIRMED");
      setOrders(current=>current.map(row=>row.id===order.id?{...row,...result.items[0]}:row));
      cashierCashOperationIds.current.delete(order.id);
      showToast(t(selfCod?"cashier.toasts.payment_saved_waiting_rider":"cashier.toasts.takeaway_payment_saved"));
      printOrder(printWindow,order.id);
    }catch(error){
      closePrintWindow(printWindow);
      console.error("CASHIER_CASH_RECEIPT_FAILED",error?.code||error?.message||"UNKNOWN");
      showToast(t("cashier.toasts.payment_failed"),"error");
    }finally{setBusyKey("");}
  };

  const payTable = async rounds => {
    if (busyKey || !Array.isArray(rounds) || !rounds.length) return;
    const payable = rounds.filter(row=>row.paymentStatus!=="paid");
    if (!payable.length) return;
    if (payable.some(order=> !["","cash"].includes(String(order.paymentMethod||"").trim().toLowerCase()) ||
      order.paymentSlipPath || order.bankTransferReviewFlow || order.paymentReviewRequired)) {
      showToast("ไม่สามารถยืนยันยอดโอนธนาคารด้วยปุ่มเงินสดได้", "error");return;
    }
    const total=payable.reduce((sum,row)=>sum+Number(row.totalAmount||0),0);
    const ok=await sweetConfirm(
      t("cashier.table.confirm_payment",{table:rounds[0].tableCode,amount:money(total)})
      +"\n\n"+t("cashier.table.payment_serving_help"),{
       title:t("cashier.table.payment_title"),
       confirmText:t("cashier.common.confirm"),
       cancelText:t("cashier.common.cancel"),type:"warning",
      });
    if(!ok)return;
    const key="table:"+tableGroupKey(rounds[0]);
    const operationId=cashierCashOperationIds.current.get(key)||
      ("cash-table-"+crypto.randomUUID());
    cashierCashOperationIds.current.set(key,operationId);
    const printWindow=openReceiptPrintWindow();
    setBusyKey("table-pay:"+tableGroupKey(rounds[0]));
    try {
      const result=await cashierRecordCashReceipt(
        tenant.id,payable.map(row=>row.id),"table",operationId);
      if(result?.confirmed!==true ||
          !Array.isArray(result.items) ||
          result.items.some(row=>row.paymentStatus!=="paid"))
        throw new Error("CASHIER_TABLE_CASH_READBACK_UNCONFIRMED");
      cashierCashOperationIds.current.delete(key);
      setOrders(current=>current.map(row=>{
        const confirmed=result.items.find(item=>item.id===row.id);
        return confirmed?{...row,...confirmed}:row;
      }));
      // A separate signed transaction closes the table only when every
      // paid round has actually been served; no browser table release.
      let closed=false;
      try {
        closed=(await settleTableSession(tenant.id,rounds[0].id))?.closed===true;
      }catch(error){
        console.warn("CASHIER_TABLE_SETTLEMENT_AFTER_PAYMENT_FAILED",error?.code||error?.message);
      }
      showToast(t(closed?"cashier.toasts.table_paid_closed":
        "cashier.toasts.table_paid_waiting_kitchen",{table:rounds[0].tableCode}));
      printTable(printWindow,rounds);
    }catch(error){
      closePrintWindow(printWindow);
      console.error("CASHIER_TABLE_CASH_RECEIPT_FAILED",error?.code||error?.message||"UNKNOWN");
      showToast(t("cashier.toasts.table_payment_failed"),"error");
    }finally{setBusyKey("");}
  };

  const callPickup = async order => {
    if (!order?.id || busyKey || order.paymentStatus!=="paid") {
      showToast("ยังไม่ยืนยันรับชำระเงิน จึงไม่สามารถเรียกรับอาหารได้", "error");
      return;
    }
    setBusyKey("pickup-call:"+order.id);
    try {
      const result=await cashierPickupAction(tenant.id,order.id,"call");
      if (!result?.item?.id) throw new Error("CASHIER_PICKUP_CALL_UNCONFIRMED");
      setOrders(current=>current.map(row=>row.id===order.id?{...row,...result.item}:row));
      showToast(t("cashier.toasts.pickup_called"));
    }catch(error){
      console.error("CASHIER_PICKUP_CALL_FAILED",error?.code||error?.message);
      showToast(t("cashier.toasts.status_update_failed"),"error");
    }finally{setBusyKey("");}
  };
  const pickupDone = async order => {
    if (!order?.id || busyKey || order.paymentStatus!=="paid") {
      showToast("ยังไม่ยืนยันรับชำระเงิน จึงไม่สามารถส่งมอบอาหารได้", "error");
      return;
    }
    setBusyKey("pickup-done:"+order.id);
    try {
      const result=await cashierPickupAction(tenant.id,order.id,"handover");
      if (!result?.item?.id || result.item.pickupStatus!=="picked_up")
        throw new Error("CASHIER_PICKUP_HANDOVER_UNCONFIRMED");
      setOrders(current=>current.map(row=>row.id===order.id?{...row,...result.item}:row));
      showToast(t("cashier.toasts.takeaway_handed_over"));
    }catch(error){
      console.error("CASHIER_PICKUP_HANDOVER_FAILED",error?.code||error?.message);
      showToast(t("cashier.toasts.status_update_failed"),"error");
    }finally{setBusyKey("");}
  };

  const canBankReconcile = order => ["owner","admin","cashier"].includes(profile?.role)&&
    order?.orderType==="delivery"&&order.paymentMethod==="promptpay"&&
    order.paymentQrMode==="confirmed_order_5m"&&order.kitchenAdmissionSource==="bank_notification_merchant_risk"&&
    order.companionKitchenRelease?.purpose==="uat_merchant_risk_kitchen_only"&&
    order.companionKitchenRelease?.status==="admitted_unverified"&&order.paymentStatus==="pending_verification"&&
    ["pending","accepted","cooking","ready"].includes(order.status)&&!order.paymentSlipPath;
  const bankReconcile = async order => {
    if(busyKey||!canBankReconcile(order))return;
    const yes=await sweetConfirm(
      "เลขที่บิล "+(order.billNo||"-")+"\nยอดรายการ "+Number(order.totalAmount||0).toFixed(2)+
      " บาท\n\nออร์เดอร์นี้ส่งเข้าครัวแล้วจาก Android/LINE Alert (ยังไม่ใช่ธนาคารรับรองยอดโอน)"+
      "\n\nคุณได้เปิดตรวจบัญชีธนาคารที่รับเงินจริงของร้าน และยืนยันว่ามียอดนี้เข้าจริงตรงกับคำสั่งซื้อใช่หรือไม่?"+
      "\n\nยืนยันแล้วระบบจะเปลี่ยนเฉพาะสถานะการเงินเป็นชำระแล้ว โดยไม่ส่ง Telegram เข้าครัวซ้ำ",
      {title:"ตรวจบัญชีรับเงินจริง",confirmText:"ยืนยันชำระแล้ว",
       cancelText:"กลับไปตรวจสอบ",cancelIcon:"arrow-left",
       variant:"cashier-bank-reconcile",type:"warning"});
    if(!yes)return;
    setBusyKey("bank-reconcile:"+order.id);
    try{
      const {data:confirmed}=await httpsCallable(functions,"reconcileCashierPgConnect")({orderId:order.id,confirmationNote:"cashier_checked_actual_store_bank_account"});
      if(confirmed?.id!==order.id||confirmed.paymentStatus!=="paid"||confirmed.bankReceiptAttested!==true)throw Error("BANK_RECONCILE_UNAVAILABLE");
      setOrders(current=>current.map(row=>row.id===confirmed.id?{...row,paymentStatus:confirmed.paymentStatus,paymentReviewRequired:false,cashierManualBankReceiptAttested:true}:row));
      showToast("บันทึกยืนยันรับเงินจริงแล้ว • สถานะชำระแล้ว (ไม่มีแจ้งครัวซ้ำ)");
    }catch(error){
      showToast("ยังยืนยันรับเงินจริงไม่ได้: "+String(error?.message||"BANK_RECONCILE_UNAVAILABLE"),"error");
    }finally{setBusyKey("");}
  };
  const canRejectLateSlip = order => ["owner","admin","cashier"].includes(profile?.role) &&
    order?.orderType==="delivery" && order.deliveryProvider==="lalamove" &&
    order.status==="pending" && order.paymentStatus==="pending_verification" &&
    order.paymentMethod==="promptpay" && order.paymentQrMode==="confirmed_order_5m" &&
    order.paymentQrSlipFallbackStatus==="submitted" && order.paymentReviewRequired===true &&
    order.slipCheckStatus==="manual_review" && Boolean(order.paymentSlipPath) &&
    !order.bankTransferReviewFlow && !order.companionKitchenRelease && !order.kitchenReleasedAt &&
    !order.paidAt && !order.lalamoveOrderId && !order.lalamoveDispatchReservation?.id &&
    order.lalamoveWalletDebitPending!==true && !["placing","confirmation_unknown","placed"].includes(String(order.lalamoveDispatchAttemptState||order.lalamoveDispatchStatus||"").toLowerCase());
  const approveLateSlip = async order => {
    if(busyKey||!canRejectLateSlip(order))return;
    const yes=await sweetConfirm(
      "เลขที่บิล "+(order.billNo||"-")+"\nยอดคำสั่งซื้อ "+Number(order.totalAmount||0).toFixed(2)+
      " บาท\n\nคุณตรวจบัญชีธนาคารที่ร้านรับเงินจริงแล้ว และยืนยันว่ายอดโอนตรงกับบิล รวมทั้งสลิปต้นฉบับไม่ซ้ำ ใช่หรือไม่?\n\nการอนุมัติจะส่งคำสั่งซื้อให้ครัวทันที",
      {title:"ตรวจบัญชีรับเงินก่อนอนุมัติ",confirmText:"ยืนยันรับเงินจริงและส่งครัว",cancelText:"กลับไปตรวจสอบ",cancelIcon:"arrow-left",variant:"cashier-bank-reconcile",type:"warning"});
    if(!yes)return;
    setBusyKey("approve-late-slip:"+order.id);
    try{
      const {data}=await httpsCallable(functions,"approveCashierLateSlip")({orderId:order.id,bankReceiptConfirmed:true});
      if(data?.id!==order.id||data.paymentStatus!=="paid"||data.bankReceiptConfirmed!==true)throw Error("CASHIER_APPROVE_UNCONFIRMED");
      setOrders(current=>current.map(row=>row.id===order.id?{...row,paymentStatus:"paid",paymentReviewRequired:false,slipCheckStatus:"manual_approved",cashierManualBankReceiptAttested:true}:row));
      showToast("แคชเชียร์ตรวจเงินเข้าและอนุมัติแล้ว • ส่งคำสั่งซื้อเข้าครัว");
    }catch(error){
      console.error("CASHIER_LATE_SLIP_APPROVE_FAILED",error?.code||"UNKNOWN");
      showToast("ยังไม่สามารถยืนยันการอนุมัติได้ กรุณาตรวจสอบข้อมูลล่าสุด","error");
    }finally{setBusyKey("");}
  };
  const rejectLateSlip = async order => {
    if(busyKey||!canRejectLateSlip(order))return;
    const reason=await sweetPrompt("ระบุเหตุผลที่ไม่อนุมัติการชำระเงิน ออเดอร์จะถูกยกเลิกและยังต้องตรวจสอบยอดเงินจริง หากลูกค้าโอนเงินมาแล้วต้องดำเนินการแยกต่างหาก","",{
      title:"ไม่อนุมัติการชำระเงิน",confirmText:"ยืนยันยกเลิกออเดอร์",cancelText:"กลับ",type:"warning",
      placeholder:"เหตุผลในการไม่อนุมัติ (อย่างน้อย 5 ตัวอักษร)"
    });
    if(reason===null)return;
    const trimmed=reason.trim();
    if([...trimmed].length<5||[...trimmed].length>500){showToast("กรุณาระบุเหตุผล 5–500 ตัวอักษร","error");return;}
    setBusyKey("reject-late-slip:"+order.id);
    try{
      const {data}=await httpsCallable(functions,"rejectCashierLateSlip")({orderId:order.id,reason:trimmed});
      if(data?.id!==order.id||data.status!=="cancelled"||data.paymentStatus!=="pending_verification"||data.financialReviewRequired!==true)
        throw Error("CASHIER_REJECT_UNCONFIRMED");
      setOrders(current=>current.map(row=>row.id===order.id?{...row,status:"cancelled",paymentStatus:"pending_verification",
        financialReviewRequired:true,cancellationSource:"cashier",paymentReviewRequired:false,slipCheckStatus:"cashier_rejected"}:row));
      showToast("ยกเลิกออเดอร์แล้ว ยอดเงินยังอยู่ระหว่างตรวจสอบ");
    }catch(error){
      console.error("CASHIER_LATE_SLIP_REJECT_FAILED",error?.code||"UNKNOWN");
      showToast("ยังไม่สามารถยืนยันการยกเลิกได้ กรุณาตรวจสอบข้อมูลล่าสุด","error");
    }finally{setBusyKey("");}
  };

  const cancelOrder = async order => {
    if (!order?.id || busyKey) return;
    // The live provider/attempt state is authoritative at cancellation time.
    // An uncertain courier job can NEVER be silently cancelled by the UI.
    if (hideCashierWholeOrderCancel(order)) {
      showToast(t("cashier.cancel_order.dispatched"),"error");return;
    }
    if (order.orderType!=="walkin" &&
      (order.paymentStatus!=="unpaid" || order.paymentReviewRequired ||
       order.paymentSlipPath || order.bankTransferReviewFlow)) {
      showToast(t("cashier.cancel_order.review_required"),"error");return;
    }
    const targetLabel=order.orderType==="delivery"
      ?t("cashier.cancel_order.delivery_target",{customer:order.recipientName||t("cashier.cancel_order.customer_fallback")})
      :order.orderType==="takeaway"
        ?t("cashier.cancel_order.takeaway_target",{queue:order.queueNo||""})
        :isWalkIn(order)
          ?t(order.serviceType==="dine_in"?"quick_order.cashier.dine_in_title":"quick_order.cashier.takeaway_title")
          :t("cashier.cancel_order.table_target",{table:order.tableCode||"-",round:order.roundNumber||1});
    const ok=await sweetConfirm(
      t("cashier.cancel_order.message",{target:targetLabel})+"\n\n"+
      t("cashier.cancel_order.warning")+
      (order.paymentStatus!=="unpaid"?"\n\n"+t("cashier.cancel_order.review_confirm_warning"):""),{
        title:t("cashier.cancel_order.title"),
        confirmText:t("cashier.common.confirm"),
        cancelText:t("cashier.common.cancel"),type:"warning",
      });
    if(!ok)return;
    setBusyKey("cancel:"+order.id);
    try{
      let updated;
      if(isWalkIn(order)&&order.paymentStatus==="paid"){
        const result=await cancelReviewedWalkIn(tenant.id,order.id);
        updated=result?.item;
      }else if(isWalkIn(order)&&order.paymentTiming==="after"){
        const result=await cancelUnpaidWalkIn(tenant.id,order.id,"cashier");
        updated=result?.item;
      }else{
        const result=await cashierCancelOrderSafely(tenant.id,order.id);
        updated=result?.item;
      }
      if(!updated?.id || updated.status!=="cancelled")throw new Error("CASHIER_CANCEL_UNCONFIRMED");
      setOrders(current=>current.map(row=>row.id===order.id?{...row,...updated}:row));
      showToast(t(isWalkIn(order)&&order.paymentStatus==="paid"?
        "cashier.cancel_order.review_recorded":"cashier.toasts.order_cancelled"));
    }catch(error){
      console.error("CASHIER_CANCEL_ORDER_FAILED",error?.code||error?.message||"UNKNOWN");
      showToast(t(cashierCancellationErrorKey(error)),"error");
    }finally{setBusyKey("");}
  };

  const assignTable = async (order, tableCode) => {
    if (!order?.id || busyKey) return;
    setBusyKey(`assign:${order.id}`);
    try {
      const result = await assignWalkInTable(tenant.id, order.id, tableCode);
      const updated = result?.item || result;
      if (updated?.id) setOrders(current => current.map(row => row.id === updated.id ? { ...row, ...updated } : row));
      showToast(t("quick_order.table.assigned"));
    } catch (error) {
      console.error("CASHIER_WALKIN_ASSIGN_FAILED", error);
      showToast(t(error?.code === "TABLE_NOT_AVAILABLE"
        ? "quick_order.table.unavailable_error"
        : "quick_order.table.assignment_failed"), "error");
    } finally { setBusyKey(""); }
  };

  const quoteLalamove = async order => {
    if(!order?.id || !tenant?.id || busyKey) return;
    if(isLalamoveCod(order)){
      showToast("COD ยังไม่ได้เปิดใช้งาน กรุณาตรวจสอบบัญชีผู้รับเงินก่อนเรียกรถ","error");
      return;
    }
    if(lalamoveUnknownOutcomes.current.has(order.id)){
      showToast("ผลเรียกรถครั้งก่อนยังไม่ยืนยัน กรุณาตรวจสอบสถานะก่อนเรียกรถใหม่","error");
      return;
    }
    setBusyKey("ll-quote:"+order.id);
    try {
      const result=await quoteLalamoveDispatch(tenant.id,order.id);
      const state=result?.item;
      if(result?.alreadyPlaced || state?.lalamoveOrderId){
        showToast("มีงานจัดส่ง Lalamove สำหรับบิลนี้อยู่แล้ว ระบบจะไม่เรียกรถซ้ำ");
        return;
      }
      if(!state?.quotationId || !Number.isFinite(Number(state.quoteFee))||
        Number(state.quoteFee)<0)throw new Error("CASHIER_LALAMOVE_QUOTE_RESPONSE_INVALID");
      // Firestore onSnapshot remains canonical, not an optimistic guessed fee.
      showToast(t("cashier.lalamove.quote_ready",{amount:money(state.quoteFee)}));
    }catch(error){
      console.error("CASHIER_LALAMOVE_QUOTE_FAILED",error?.code||error?.message||"UNKNOWN");
      showToast(lalamoveErrorText(error,t,money),"error");
    }finally{setBusyKey("");}
  };

  const placeLalamove = async (order, approvedFee) => {
    if(!order?.id || !tenant?.id || busyKey ||
      lalamovePlacementFlight.current.has(order.id))return;
    if(isLalamoveCod(order)){
      showToast("COD ยังไม่เปิดใช้งาน จึงไม่เรียกรถโดยอัตโนมัติ","error");return;
    }
    if(lalamoveUnknownOutcomes.current.has(order.id)){
      showToast("การเรียกรถครั้งก่อนยังรอตรวจสอบ กรุณาอัปเดทสถานะก่อน","error");return;
    }
    const checkoutFee=Number(order.deliveryBaseFee||0);
    const fee=Number(approvedFee);
    if(!Number.isFinite(fee)||fee<0){
      showToast(t("cashier.lalamove.generic_error"),"error");return;
    }
    const difference=Math.max(0,fee-checkoutFee);
    lalamovePlacementFlight.current.add(order.id);
    try{
      const ok=await sweetConfirm(difference>.009
        ?t("cashier.lalamove.confirm_difference",{
          checkout:money(checkoutFee),current:money(fee),difference:money(difference)})
        :t("cashier.lalamove.confirm_call",{amount:money(fee)}),{
         title:t("cashier.lalamove.confirm_title"),
         confirmText:t("cashier.common.confirm"),
         cancelText:t("cashier.common.cancel"),
         type:difference>.009?"warning":"info",
        });
      if(!ok)return;
      setBusyKey("ll-place:"+order.id);
      try{
        const outcome=await placeWithFreshLalamoveQuote({
          order,approval:{approveDifference:difference>.009,approvedFee:fee},
          // A fresh Firebase provider quotation is always compared with the
          // amount staff just confirmed. Never inherit price approval when
          // a new quote is higher OR lower.
          forceRefresh:true,
          quote:async()=>{
            const response=await quoteLalamoveDispatch(tenant.id,order.id);
            const fresh=await getOperationalOrderFromServer(tenant.id,order.id);
            if(!fresh||fresh.id!==order.id)throw new Error("CASHIER_LALAMOVE_ORDER_READBACK_FAILED");
            const item=response?.item||{};
            return {item,order:fresh,alreadyPlaced:response?.alreadyPlaced===true};
          },
          place:approval=>placeLalamoveDispatch(tenant.id,order.id,approval),
          onQuote:fresh=>setOrders(current=>current.map(row=>
            row.id===fresh.id?{...row,...fresh}:row)),
        });
        if(outcome.kind==="priceChanged"){
          const latestFee=Number(outcome.result.item.quoteFee);
          showToast(t(lalamoveFeeChanged(latestFee,checkoutFee)?
            "cashier.lalamove.price_changed":"cashier.lalamove.quote_ready",{
              amount:money(latestFee)}),"warning");
          return; // the new price needs an explicit SECOND click/approval.
        }
        if(outcome.kind==="alreadyPlaced"){
          showToast("มีงานจัดส่ง Lalamove สำหรับบิลนี้อยู่แล้ว ระบบไม่เรียกรถซ้ำ");
          return;
        }
        const state=outcome.result?.item||{};
        if(!state.lalamoveOrderId){
          lalamoveUnknownOutcomes.current.add(order.id);
          throw new Error("LALAMOVE_DISPATCH_CONFIRMATION_UNKNOWN");
        }
        showToast(state.walletDebitPending?
          t("cashier.lalamove.fod_wallet_debit_pending"):
          t("cashier.lalamove.placed"),state.walletDebitPending?"error":"success");
      }catch(error){
        const code=String(error?.details?.code||error?.message||error?.code||"");
        if(/CONFIRMATION_UNKNOWN|RECONCILIATION_REQUIRED|ORDER_CREATE_FAILED|UNKNOWN_ERROR|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(code))
          lalamoveUnknownOutcomes.current.add(order.id);
        console.error("CASHIER_LALAMOVE_PLACE_FAILED",error?.code||error?.message||"UNKNOWN");
        showToast(lalamoveErrorText(error,t,money),"error");
      }finally{setBusyKey("");}
    }finally{lalamovePlacementFlight.current.delete(order.id);}
  };

  const refreshLalamove = async order => {
    const previous = Number(refreshAt.current.get(order.id) || 0);
    const remaining = LALAMOVE_STATUS_COOLDOWN_MS - (Date.now() - previous);
    if (remaining > 0) {
      showToast(t("cashier.lalamove.refresh_cooldown", { seconds: Math.ceil(remaining / 1000) }), "warning");
      return;
    }
    refreshAt.current.set(order.id, Date.now());
    setBusyKey(`ll-refresh:${order.id}`);
    try {
      await refreshLalamoveDispatch(tenant.id, order.id);
      const current=await getOperationalOrderFromServer(tenant.id,order.id);
      const provider=String(current?.lalamoveOrderStatus||"").toUpperCase();
      if(current?.lalamoveOrderId ||
        ["CANCELED","CANCELLED","REJECTED","EXPIRED"].includes(provider)){
        lalamoveUnknownOutcomes.current.delete(order.id);
      }
      showToast(t("cashier.lalamove.status_refreshed"));
    } catch (error) {
      console.error("CASHIER_LALAMOVE_REFRESH_FAILED", error);
      showToast(lalamoveErrorText(error, t, money), "error");
      if (error?.code !== "RESOURCE_EXHAUSTED") refreshAt.current.delete(order.id);
    } finally { setBusyKey(""); }
  };

  const cancelLalamove = async order => {
    const ok = await sweetConfirm(t("cashier.lalamove.cancel_confirm"), {
      title: t("cashier.lalamove.cancel_title"),
      confirmText: t("cashier.lalamove.cancel_confirm_button"),
      cancelText: t("cashier.common.cancel"),
      type: "warning",
    });
    if (!ok) return;
    setBusyKey(`ll-cancel:${order.id}`);
    try {
      await cancelLalamoveDispatch(tenant.id, order.id);
      showToast(t("cashier.lalamove.cancel_success"));
    } catch (error) {
      console.error("CASHIER_LALAMOVE_CANCEL_FAILED", error);
      showToast(lalamoveErrorText(error, t, money), "error");
    } finally { setBusyKey(""); }
  };

  const openMoveTable = rounds => {
    const source = rounds[0];
    const available = tables.filter(table => table.active !== false
      && (!table.status || table.status === "available")
      && !table.walkInOrderId
      && String(table.code || table.id) !== String(source.tableCode));
    if (!available.length) {
      showToast(t("cashier.table_move.no_available_tables"), "error");
      return;
    }
    setMoveTargetId(String(available[0].id));
    setMoveGroup({ rounds, available });
  };

  const confirmMoveTable = async () => {
    if (!moveGroup?.rounds?.length || !moveTargetId || busyKey) return;
    const rounds = moveGroup.rounds;
    const source = rounds[0];
    const target = moveGroup.available.find(table => String(table.id) === String(moveTargetId));
    const label = target?.name || target?.code || moveTargetId;
    const ok = await sweetConfirm(
      `${t("cashier.table_move.confirm_message", { from: source.tableCode, to: label })}\n\n${t("cashier.table_move.confirm_warning")}`,
      {
        title: t("cashier.table_move.confirm_title"),
        confirmText: t("cashier.table_move.confirm_action"),
        cancelText: t("cashier.common.cancel"),
        type: "warning",
      },
    );
    if (!ok) return;
    setBusyKey(`move:${tableGroupKey(source)}`);
    try {
      await moveTableSession(tenant.id, {
        fromTableCode: source.tableCode,
        fromTableToken: source.tableToken,
        toTableId: moveTargetId,
        orders: rounds.map(order => ({ id: order.id })),
      });
      showToast(t("cashier.table_move.success", { from: source.tableCode, to: label }));
      setMoveGroup(null);
      setMoveTargetId("");
    } catch (error) {
      console.error("CASHIER_TABLE_MOVE_FAILED", error);
      const key = error?.code === "SOURCE_TABLE_NOT_ACTIVE" ? "cashier.table_move.source_not_active"
        : error?.code === "TARGET_TABLE_NOT_AVAILABLE" ? "cashier.table_move.target_not_available"
          : error?.code === "MOVE_ORDER_NOT_UNPAID" ? "cashier.table_move.order_not_unpaid"
            : "cashier.table_move.failed";
      showToast(key === "cashier.table_move.failed" ? t(key, { code: error?.code || "UNKNOWN" }) : t(key), "error");
    } finally { setBusyKey(""); }
  };

  // The shared link contains a destination from this specific order, not
  // the current device's location. Never share internal app/auth URLs.
  const shareDriverLocation = async order => {
    const url = deliveryDriverMapsUrl(order, storeLocation);
    if (!url) {
      showToast(t("cashier.delivery.driver_missing_coordinates"), "error");
      return;
    }
    const queue = String(order.queueNo || order.id || "-").trim();
    const address = String(order.deliveryAddress || "").trim() || "-";
    const title = t("cashier.delivery.driver_share_title", { queue });
    const message = t("cashier.delivery.driver_share_message", { queue, address });
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text: message, url });
        return;
      } catch (error) {
        // Cancelling a share must never silently copy the customer's location.
        if (error?.name === "AbortError") return;
        console.warn("CASHIER_DRIVER_NATIVE_SHARE_FAILED", error);
      }
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("CLIPBOARD_UNAVAILABLE");
      await navigator.clipboard.writeText(message + "\n" + url);
      showToast(t("cashier.delivery.driver_share_copied"));
    } catch {
      await sweetPrompt(t("cashier.delivery.driver_share_copy_help"), url, {
        title,
        confirmText: t("cashier.common.confirm"),
        readOnly: true,
      });
    }
  };

  const copyTakeawayLink = async () => {
    if (!takeawayUrl) {
      showToast(translated(t, "cashier.takeaway_tools.store_unavailable", "Store information is unavailable. Refresh the page and try again."), "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(takeawayUrl);
      showToast(t("cashier.takeaway_tools.copy_done"));
    } catch {
      await sweetPrompt(t("cashier.takeaway_tools.copy_blocked"), takeawayUrl, {
        title: t("cashier.takeaway_tools.copy_title"),
        confirmText: t("cashier.takeaway_tools.close"),
        readOnly: true,
      });
    }
  };

  const actions = {
    pay,
    payTable,
    callPickup,
    pickupDone,
    cancelOrder,
    canBankReconcile,
    bankReconcile,
    canRejectLateSlip,
    approveLateSlip,
    rejectLateSlip,
    assignWalkIn: assignTable,
    quote: quoteLalamove,
    place: placeLalamove,
    refresh: refreshLalamove,
    cancelLalamove,
    moveTable: openMoveTable,
    viewBill: (orders, slipUrl = "") => {
      billPreviewTriggerRef.current = document.activeElement;
      const withBillNo = order => ({ ...order, billNo: order.billNo || order.billId || String(order.id || "").trim().slice(0, 12).toUpperCase() });
      setBillPreview({ orders: Array.isArray(orders) ? orders.map(withBillNo) : withBillNo(orders), slipUrl });
    },
  };
  const closeBillPreview = useCallback(() => {
    setBillPreview(null);
    window.requestAnimationFrame(() => billPreviewTriggerRef.current?.focus?.());
  }, []);

  if (authState.status === "loading" || tenantState.status === "loading" || !stylesReady || (allowedRole && loading)) {
    return <PageReadyOverlay context={t("cashier.header.title")} title={t("cashier.loading.title")} message={t("cashier.loading.preparing")} />;
  }
  if (!profile) return <Navigate to="/login?next=%2Fcashier" replace />;
  if (!allowedRole) return <Navigate to="/" replace />;
  if (tenantState.status === "error" || !tenant) return <Navigate to="/" replace />;

  return (
    <>
      <header className="app-header">
        <div className="brand"><span className="brand-mark">PG</span>{t("cashier.header.title")}</div>
        <div className="app-header-actions" data-header-actions>
          <LocaleSwitcher style={{ marginLeft: 0, marginRight: 0 }} />
          {ordersSynced ? <TelegramOrderFocus orders={active.filter(order => order.orderType === "delivery")} role="cashier" /> : null}
          {ordersSynced ? <CashierOrderNotifier orders={orders} onToast={showToast} surface="cashier" /> : null}
          <UserMenu profile={profile} />
        </div>
      </header>

      <div id="demoBanner"></div>

      <main className="container cashier-shell">
        <section className="hero cashier-hero">
          <div className="cashier-hero-copy">
            <div className="cashier-hero-title-row">
              <h1>{t("cashier.hero.title")}</h1>
              <div className="cashier-hero-actions">
                <a className="btn cashier-hero-order-btn" href={cashierRoute("/quick-order")} aria-label={t("quick_order.entry.button")} title={t("quick_order.entry.description")}>
                  <i className="bi bi-lightning-charge app-icon" aria-hidden="true"></i>
                  <span>{translated(t, "quick_order.entry.short_button", t("kitchen.actions.accept"))}</span>
                </a>
                <a className="btn cashier-hero-order-btn cashier-hero-queue-btn" href={cashierRoute("/waiting-queue")} aria-label={t("cashier.takeaway_tools.waiting_queue_aria")} title={t("cashier.takeaway_tools.waiting_queue_aria")}>
                  <i className="bi bi-person-standing app-icon" aria-hidden="true"></i>
                  <span>{t("cashier.takeaway_tools.waiting_queue")}</span>
                </a>
              </div>
            </div>
            <p>{t("cashier.hero.description")}</p>
          </div>
        </section>

        <section className="cashier-action-bar" aria-label={t("cashier.takeaway_tools.aria_label")}>
          <div className="cashier-action-title"><strong>{t("cashier.takeaway_tools.title")}</strong><span>{t("cashier.takeaway_tools.subtitle")}</span></div>
          <div className="cashier-actions">
            <button className="btn btn-primary" type="button" id="showTakeawayQr" aria-label={t("cashier.takeaway_tools.show_qr_aria")} title={t("cashier.takeaway_tools.show_qr_aria")} onClick={() => takeawayUrl ? setTakeawayQrOpen(true) : showToast(translated(t, "cashier.takeaway_tools.store_unavailable", "Store information is unavailable. Refresh the page and try again."), "error")}><i className="bi bi-qr-code app-icon"></i><span>{t("cashier.takeaway_tools.qr_label")}</span></button>
            <a className="btn btn-warning" id="openTakeawayOrder" href={takeawayUrl || undefined} target="_blank" rel="noopener noreferrer" aria-label={t("cashier.takeaway_tools.open_order_aria")} title={t("cashier.takeaway_tools.open_order_aria")}><i className="bi bi-plus-lg app-icon"></i><span>{t("cashier.takeaway_tools.open_order")}</span></a>
            <button className="btn cashier-copy-action" type="button" id="copyTakeawayUrl" aria-label={t("cashier.takeaway_tools.copy_link_aria")} title={t("cashier.takeaway_tools.copy_link_aria")} onClick={copyTakeawayLink}><i className="bi bi-clipboard app-icon"></i><span>{t("cashier.takeaway_tools.copy_link")}</span></button>
          </div>
        </section>

        <section className="cashier-workspace" aria-labelledby="cashierQueueTitle">
          <header className="cashier-section-head">
            <div><h2 id="cashierQueueTitle">{t("cashier.queue.title")}</h2><p>{t("cashier.queue.description")}</p></div>
            <span id="cashierOrderCount" className="cashier-order-count">{t("cashier.queue.count", { count: cards.length })}</span>
          </header>
          {loadError ? <div className="upload-error" role="alert">{loadError}</div> : null}
          <div id="orderGrid" className="cashier-order-grid">
            {cards.length ? cards.map(card => {
              const busy = Boolean(busyKey);
              if (card.type === "table") return <TableBillCard key={card.key} group={card.group} t={t} money={money} formatTime={formatTime} busy={busy} actions={actions} />;
              if (card.type === "walkin") return <WalkInCard key={card.key} order={card.order} tables={tables} active={active} t={t} money={money} formatTime={formatTime} busy={busy} actions={actions} />;
              if (card.type === "takeaway") return <TakeawayCard key={card.key} order={card.order} t={t} money={money} formatTime={formatTime} busy={busy} actions={actions} />;
              return <DeliveryCard key={card.key} order={card.order} t={t} money={money} formatTime={formatTime} busyKey={busyKey} slipUrl={card.order.paymentSlipUrl || slipUrls[card.order.id] || ""} busy={busy} actions={actions} onShareDriver={shareDriverLocation} storeLocation={storeLocation} />;
            }) : <div className="cashier-empty"><span className="cashier-empty-mark" aria-hidden="true"></span><strong>{t("cashier.queue.empty_title")}</strong><span>{t("cashier.queue.empty_help")}</span></div>}
          </div>
        </section>
      </main>

      <TableMoveDialog
        value={moveGroup ? { targetId: moveTargetId, setTargetId: setMoveTargetId } : null}
        tables={moveGroup?.available || []}
        fromCode={moveGroup?.rounds?.[0]?.tableCode || ""}
        busy={Boolean(busyKey)}
        t={t}
        onClose={() => { if (!busyKey) { setMoveGroup(null); setMoveTargetId(""); } }}
        onConfirm={confirmMoveTable}
      />
      <TakeawayQrModal open={takeawayQrOpen} url={takeawayUrl} t={t} onClose={() => setTakeawayQrOpen(false)} onCopy={copyTakeawayLink} />
      <CashierBillPreviewModal preview={billPreview} slipUrls={slipUrls} t={t} money={money} formatTime={formatTime} onClose={closeBillPreview} />
      <ParityFooter />
    </>
  );
}
