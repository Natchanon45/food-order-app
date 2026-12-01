// Read-only display projection: never a payment confirmation.
export function displaySnapshotAvailable(metadata) {
  return metadata?.fromCache === false && metadata?.hasPendingWrites === false;
}
// A missing document is a valid empty display; a malformed scope is not.
export function displaySnapshotMatchesScope(snapshot, tenantId, displayId) {
  return snapshot === null || Boolean(snapshot && tenantId && displayId &&
    snapshot.tenantId === tenantId && snapshot.displayId === displayId);
}

export function displayPayment(snapshot, tenantId, displayId) {
  const payment = snapshot?.paymentQr;
  if (!payment || snapshot.status !== "editing" ||
      !Array.isArray(snapshot.items) || !snapshot.items.length ||
      !Number.isFinite(snapshot.total) || snapshot.total <= 0) return null;
  if (snapshot.tenantId !== tenantId || snapshot.displayId !== displayId ||
      payment.tenantId !== tenantId || payment.displayId !== displayId ||
      payment.method !== "promptpay" ||
      !Number.isFinite(payment.amount) ||
      Math.round(payment.amount * 100) !== Math.round(snapshot.total * 100)) return null;
  return payment;
}
export function displayPaymentPayload(payment) {
  return payment && !payment.error && typeof payment.payload === "string"
    ? payment.payload : "";
}
