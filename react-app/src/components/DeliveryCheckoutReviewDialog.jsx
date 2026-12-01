import { AppModal } from "@/components/AppModal";
import { PublicCartList } from "@/components/PublicStorefront";
import { useI18n } from "@/i18n/I18nProvider";
import "@/ui/delivery-checkout-review.css";

// LUKKAJA checkout review dialog using the shared AppModal chrome.
// Visual review is NOT bank/payment authorization.
export function DeliveryCheckoutReviewDialog({
  open, onClose, onConfirm, busy = false, cart = [], subtotal = 0, fee = 0,
  discount = 0, discountLabel = "", total = 0,
  paymentMethod = "", paymentEnabled = false, stripeEnabled=false,codEnabled = false, usesLalamove = false, routePending = false, routeError = "", routeReady = false, storeReady = false,
  uploadPending = false, paymentLocked = false, onPaymentMethodChange, money,
  qrReady = false, qrStatus = "loading", onRetryQr, onRetryRoute,
}) {
  const { t } = useI18n();
  if (!open) return null;
  const cartCount = cart.reduce((sum, row) => sum + Number(row.qty || 0), 0);
  const lockedBusy = busy || uploadPending;
  return (
    <AppModal
      open={open}
      id="deliveryCheckoutReviewDialog"
      className="delivery-review-modal"
      width={560}
      aria-modal="true"
      title="สรุปคำสั่งซื้อ"
      description="ตรวจสอบรายการและวิธีชำระเงินก่อนยืนยัน"
      onClose={onClose}
      busy={lockedBusy}
      footer={<>
        <button type="button" className="btn" id="editCheckoutOrder"
          disabled={lockedBusy} onClick={onClose}>
          <i className="bi bi-pencil app-icon" aria-hidden="true" /> กลับไปแก้ไข
        </button>
        <button type="button" className="btn btn-primary" id="confirmCheckoutOrder"
          disabled={lockedBusy || !cart.length || !((paymentMethod === "promptpay" && paymentEnabled && qrReady) || (paymentMethod === "cod" && codEnabled) || (paymentMethod==="stripe_connect"&&stripeEnabled)) || !routeReady || !storeReady}
          onClick={onConfirm}>
          <i className={"bi bi-" + (busy ? "hourglass-split" : "check-lg") + " app-icon"} aria-hidden="true" />
          {" "}{busy ? "กำลังบันทึก..." : paymentMethod==="stripe_connect"?"สรุปคำสั่งซื้อและชำระเงิน":"ยืนยันชำระเงิน"}
        </button>
      </>}
    >
      <section className="card delivery-review-cart" aria-label="รายการอาหารในคำสั่งซื้อ">
        <div className="section-title">
          <h2><i className="bi bi-cart3 app-icon" aria-hidden="true"></i><span>{t("delivery.checkout.menu.cart_title")}</span></h2>
          <span className="badge">{t("delivery.checkout.menu.cart_count", { count: cartCount })}</span>
        </div>
        <div id="deliveryReviewItems">
          <PublicCartList items={cart} prefix="delivery.checkout.cart" readOnly
            emptyTextKey="delivery.checkout.menu.cart_empty" />
        </div>
      </section>
      <section className="delivery-review-summary" aria-label="สรุปยอดชำระ">
        <div><span>ค่าอาหาร</span><strong>{money(subtotal)} บาท</strong></div>
        <div><span>ค่าจัดส่ง</span><strong>{routeReady ? money(fee)+" บาท" : "—"}</strong></div>
        {routeReady && discount > 0 ? <div>
          <span>{discountLabel || "ส่วนลด"}</span>
          <strong>−{money(discount)} บาท</strong>
        </div> : null}
        <div className="delivery-review-total">
          <span>ยอดรวมพร้อมค่าส่ง</span><strong>{routeReady ? money(total)+" บาท" : "—"}</strong>
        </div>
      </section>
      {routePending || routeError ? <div className="delivery-review-summary" role={routeError?"alert":"status"}>
        <span>{routePending ? t(usesLalamove?"delivery.checkout.distance.lalamove_loading":"delivery.checkout.distance.calculating") : t(usesLalamove?(routeError.includes("LALAMOVE_COD_UNAVAILABLE")?"delivery.checkout.distance.lalamove_cod_unavailable":routeError.includes("ERR_OUT_OF_SERVICE_AREA")?"delivery.checkout.distance.lalamove_out_of_service_area":"delivery.checkout.distance.lalamove_unavailable"):"delivery.checkout.distance.route_failed")}</span>
        {routeError && !paymentLocked && <button type="button" className="btn btn-sm" disabled={lockedBusy} onClick={onRetryRoute}><i className="bi bi-arrow-clockwise app-icon" aria-hidden="true"/> {t("kitchen.loading.retry")}</button>}
      </div> : null}
      <fieldset className="delivery-review-payment" id="reviewPaymentMethod" data-payment-method={paymentMethod}>
        <legend>วิธีชำระเงิน *</legend>
        {[
          {value:"promptpay", label:t("delivery.checkout.payment.promptpay_option"), icon:"qr-code", available:paymentEnabled},
          {value:"stripe_connect",label:"Stripe PromptPay / บัตร (Sandbox)",icon:"credit-card",available:stripeEnabled},
          {value:"cod", label:"เก็บเงินปลายทาง (COD)", icon:"cash-stack", available:codEnabled},
        ].filter(method => method.available).map(method =>
          <label key={method.value} className={"delivery-payment-option" + (paymentMethod === method.value ? " is-selected" : "")}>
            <input type="radio" name="reviewPaymentMethod" value={method.value}
              checked={paymentMethod === method.value} disabled={lockedBusy || paymentLocked}
              onChange={() => onPaymentMethodChange?.(method.value)} />
            <i className={"bi bi-" + method.icon} aria-hidden="true"/>
            <span>{method.label}</span>
          </label>
        )}
        {!paymentEnabled && !stripeEnabled && !codEnabled ? <p role="status">{t("admin.delivery_settings.payment_method_unavailable")}</p> : null}
        {usesLalamove && paymentMethod === "cod" ? <div role="note" className="delivery-cod-disclosure">
          ค่าบริการเก็บเงินปลายทาง Lalamove 30.00 บาท ชำระแยกกับพนักงานจัดส่ง ไม่รวมในบิลร้านค้า
          <div>ร้านค้าจะประสานการเก็บเงินและจัดส่งก่อนยืนยันการเรียกรถ</div>
          <div>ยอดรวมที่ต้องชำระเมื่อรับสินค้า <strong>{routeReady ? money(total + 30)+" บาท" : "—"}</strong></div>
          {routePending ? <div>กำลังตรวจสอบบริการ COD และค่าส่ง...</div> : routeError ? <div role="alert">ยังไม่สามารถยืนยันบริการ COD ได้ กรุณาเลือกวิธีชำระเงินอื่น</div> : null}
        </div> : null}
      </fieldset>
      {paymentMethod==="promptpay"&&!qrReady&&<div className="delivery-review-summary" role={qrStatus==="loading"?"status":"alert"}>
        <strong>{qrStatus==="loading"?"กำลังตรวจสอบความพร้อมของ QR ชำระเงิน":"ยังไม่สามารถเปิด QR ชำระเงินของร้านได้"}</strong>
        {qrStatus!=="loading"&&<><small>ยังไม่ได้สร้างคำสั่งซื้อและยังไม่ต้องโอนเงินหรือแนบสลิป</small>
          <button type="button" className="btn btn-sm" onClick={onRetryQr} disabled={lockedBusy}>
            <i className="bi bi-arrow-clockwise app-icon" aria-hidden="true"/> ตรวจสอบอีกครั้ง
          </button></>}
      </div>}
    </AppModal>
  );
}
