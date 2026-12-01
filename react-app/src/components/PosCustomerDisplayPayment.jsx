import {ThaiPaymentQR} from "@/components/ThaiPaymentQR";
import {useMemo,useState} from "react";
import {qrDataUrl} from "@/utils/localQr";
import {displayPayment,displayPaymentPayload} from "@/data/customerDisplayPresentation.mjs";

// A presentation component only; the snapshot is supplied by the parent.
export function PosCustomerDisplayPayment({snapshot,tenantId,displayId,t,formatNumber}) {
  const money = value => formatNumber(Number(value || 0), {minimumFractionDigits:2, maximumFractionDigits:2});
  const payment = displayPayment(snapshot,tenantId,displayId);
  const payload = displayPaymentPayload(payment);
  // Compute from the current snapshot in the same render as the total.
  // Never retain the previous image in an effect or fetch a remote QR image.
  const paymentQrSrc = useMemo(() => {
    try { return payload ? qrDataUrl(payload, { size: 320, margin: 4 }) : ""; }
    catch { return ""; }
  }, [payload]);
  const [failedQr,setFailedQr]=useState("");
  const paymentQrFailed = Boolean(paymentQrSrc && failedQr === paymentQrSrc);
  const paymentVisible = Boolean(payment);
  if(displayId?.startsWith("quick-order-")){
    return <section id="paymentQrPanel" className="payment-qr-card" hidden={!paymentVisible}>
      {paymentVisible&&payload&&!payment.error?<ThaiPaymentQR key={payload} payload={payload}
        amount={money(payment.amount)+" บาท"} recipient={payment.accountName||payment.shopName||""}
        imageId="paymentQrImage" amountId="paymentQrAmount" recipientId="paymentQrVerify"/>:
        paymentVisible?<div id="paymentQrError" role="status">{payment.error||t("pos_customer_display.payment.qr_wait")}</div>:null}
    </section>;
  }
  return (
          <section id="paymentQrPanel" className="payment-qr-card" hidden={!paymentVisible}>
            <div className="payment-qr-copy"><span>{t("pos_customer_display.payment.title")}</span><strong id="paymentQrAmount">{t("pos_customer_display.payment.amount", { amount: money(payment?.amount) })}</strong><p id="paymentQrVerify">{payment?.error ? t("pos_customer_display.payment.setup_wait") : (payment?.accountName || payment?.shopName || "-")}</p></div>
            <div className="payment-qr-image-wrap">
              <div className="thai-qr-payment-header" aria-label="Thai QR Payment"><img className="thai-qr-payment-logo" src="/assets/images/payment-branding/thai-qr-payment.svg" alt="Thai QR Payment" /></div>
              <div className="payment-qr-body">
                <div className="promptpay-brand"><img className="promptpay-brand-logo" src="/assets/images/payment-branding/promptpay.svg" alt="PromptPay" /></div>
                <div className="payment-qr-code">
                  <img key={paymentQrSrc} id="paymentQrImage" className="payment-qr-image" src={paymentVisible && !paymentQrFailed ? paymentQrSrc || undefined : undefined} alt={t("pos_customer_display.payment.qr_alt")} hidden={!paymentQrSrc || Boolean(payment?.error) || paymentQrFailed} onError={() => setFailedQr(paymentQrSrc)} />
                  <span className="thai-qr-center-mark" aria-hidden="true"><img src="/assets/images/payment-branding/thai-qr-payment-mark.png" alt="" /></span>
                  <div id="paymentQrError" className="payment-qr-error" hidden={!payment?.error && paymentQrSrc && !paymentQrFailed}>{payment?.error || (!paymentQrSrc || paymentQrFailed ? t("pos_customer_display.payment.qr_wait") : "")}</div>
                </div>
              </div>
            </div>
          </section>
  );
}
