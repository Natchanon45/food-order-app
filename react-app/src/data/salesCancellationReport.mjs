/* The ledger's payment field is historical: cancelled sale is excluded,
 * but its receipt and source remain visible under the cancelled filter.
 * A partly voided paid bill stays normal, with cancelled lines itemized. */
export const isCancelledSalesOrder = order => String(order?.status || "").toLowerCase()==="cancelled";
// Presentation only: unresolved financial review is not a refund or payment.
export const receiptFinancialReviewRequired = rows =>
  Array.isArray(rows) && rows.some(order =>
    isCancelledSalesOrder(order) && order.financialReviewRequired === true);
// Read-only classification from a verified tenant snapshot; never mutate the
// operational order or infer payment from an elapsed QR.
export function isExpiredSalesOrder(order, nowMs = Date.now()) {
  if (order?.orderType !== "delivery" || order.status !== "pending" ||
      order.paymentStatus !== "pending_verification" || order.paymentMethod !== "promptpay" ||
      order.paymentQrMode !== "confirmed_order_5m" || order.paymentReviewRequired === true ||
      order.paymentSlipPath || order.paymentSlipUrl || order.slipEvidenceSha256 ||
      order.slipCheckStatus || order.bankSlipRecheck === "requested" ||
      order.companionKitchenRelease?.status ||
      (Array.isArray(order.paymentSlipHistory) && order.paymentSlipHistory.length > 0)) return false;
  const started = Date.parse(order.paymentQrStartedAtUTC || "");
  const expiry = Date.parse(order.paymentQrExpiresAtUTC || "");
  return Number.isFinite(nowMs) && Number.isFinite(started) && Number.isFinite(expiry) &&
    expiry - started === 5 * 60 * 1000 && nowMs >= expiry;
}
export const isReceiptHistoryOrder = order =>
  isCancelledSalesOrder(order) || order?.paymentStatus==="paid" || order?.status==="paid";
export const receiptCancellationSource = rows => {
  const sources = new Set(rows.map(x=>x?.cancellationSource).filter(x=>x==="cashier"||x==="kitchen"));
  return sources.size===1 ? [...sources][0] : sources.size>1 ? "mixed" : "unknown";
};
export const itemCancellationSource = item =>
  ["cashier","kitchen"].includes(item?.cancellationSource) ? item.cancellationSource : "unknown";
// Receipt history needs to show what the bill was worth before the whole
// bill was voided. This is DISPLAY-ONLY and must never feed sales KPIs.
// Partial menu cancellations already lower totalAmount; a last-line void
// can leave totalAmount=0, so fall back to the preserved original paid total.
export const historicalReceiptNet = order => {
  const net = Number(order?.totalAmount);
  if (Number.isFinite(net) && net > 0) return net;
  for (const value of [order?.originalPaidTotal, order?.originalUnpaidTotal, order?.originalTotalAmount]) {
    const original = Number(value);
    if (Number.isFinite(original) && original > 0) return original;
  }
  return Number.isFinite(net) ? net : 0;
};
export const receiptHistoryDisplayNet = orders =>
  (Array.isArray(orders) ? orders : []).reduce((sum, order) => sum + historicalReceiptNet(order), 0);

export const reportedSalesNet = (rows, nowMs = Date.now()) =>
  rows.reduce((sum,o) => sum + (isCancelledSalesOrder(o) || isExpiredSalesOrder(o, nowMs) ? 0 : Number(o?.totalAmount||0)), 0);


// Historical presentation only. Do not restore ledger amounts or book revenue.
export function historicalReceiptBreakdown(order) {
  const net = historicalReceiptNet(order);
  const discount = Number(order?.discountAmount ?? order?.discount ?? order?.deliveryPromotionDiscount ?? 0);
  let deliveryFee = Number(order?.deliveryFee || 0);
  let subtotal = Number(order?.subtotalAmount ?? (net - deliveryFee + discount));
  if (isCancelledSalesOrder(order) && Number(order?.totalAmount) === 0 && net > 0) {
    const lines = (Array.isArray(order.items) ? order.items : [])
      .reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0), 0);
    if (subtotal === 0 && lines > 0) subtotal = lines;
    if (order.orderType === "delivery" && deliveryFee === 0) {
      deliveryFee = Math.max(0, Math.round((net + discount - subtotal) * 100) / 100);
    }
  }
  return { net, subtotal, deliveryFee, discount };
}

// A server-assigned bill label is shared by the single-order report and print
// view. It is display-only: grouping and accounting continue using their
// existing canonical identifiers.
export function explicitReceiptBillLabel(order) {
  for (const value of [order?.billNo, order?.receiptNumber, order?.billNumber, order?.billId]) {
    if (typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value.trim())) return value.trim();
  }
  return "";
}
