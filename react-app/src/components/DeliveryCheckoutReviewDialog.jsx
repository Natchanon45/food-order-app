import { AppModal } from "@/components/AppModal";
import { PublicCartList } from "@/components/PublicStorefront";
import { useI18n } from "@/i18n/I18nProvider";
import "@/ui/delivery-checkout-review.css";

// LUKKAJA checkout review dialog using the shared AppModal chrome.
// Visual review is NOT bank/payment authorization.
export function DeliveryCheckoutReviewDialog({
  open, onClose, onConfirm, busy = false, cart = [], subtotal = 0, fee = 0,
  discount = 0, discountLabel = "", total = 0,
  paymentMethod = "", paymentEnabled = false, routeReady = false, storeReady = false,
  uploadPending = false, paymentLocked = false, onPaymentMethodChange, money,
  qrReady = false, qrStatus = "loading", onRetryQr,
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
          disabled={lockedBusy || !cart.length || !paymentEnabled || !qrReady || paymentMethod !== "promptpay" || !routeReady || !storeReady}
          onClick={onConfirm}>
          <i className={"bi bi-" + (busy ? "hourglass-split" : "check-lg") + " app-icon"} aria-hidden="true" />
          {" "}{busy ? "กำลังบันทึก..." : "ยืนยันชำระเงิน"}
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
        <div><span>ค่าจัดส่ง</span><strong>{money(fee)} บาท</strong></div>
        {discount > 0 ? <div>
          <span>{discountLabel || "ส่วนลด"}</span>
          <strong>−{money(discount)} บาท</strong>
        </div> : null}
        <div className="delivery-review-total">
          <span>ยอดรวมพร้อมค่าส่ง</span><strong>{money(total)} บาท</strong>
        </div>
      </section>
      <fieldset className="delivery-review-payment" id="reviewPaymentMethod" data-payment-method={paymentMethod}>
        <legend>วิธีชำระเงิน *</legend>
        {paymentEnabled?
          <label className={"delivery-payment-option" + (paymentMethod === "promptpay" ? " is-selected" : "")}>
            <input type="radio" value="promptpay" checked={paymentMethod === "promptpay"}
              disabled={lockedBusy || paymentLocked}
              onChange={() => onPaymentMethodChange?.("promptpay")} name="reviewPaymentMethod" />
            <i className="bi bi-qr-code" aria-hidden="true" />
            <span>{t("delivery.checkout.payment.promptpay_option")}</span>
          </label>:<p role="status">{t("admin.delivery_settings.payment_method_unavailable")}</p>}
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
