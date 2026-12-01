import { deliveryKitchenAdmitted } from "./deliveryKitchenGate.js";

// Port of LUKKAJA restaurant_orders.go confirmedPromptPayQRHiddenFromStaff
// and stripeConnectOrderHiddenFromStaff. Preserve the original order for the
// customer's QR, late-slip fallback and expiry report; this is a staff queue
// projection, never a payment or cancellation transition.
export function deliveryStaffVisible(order = {}) {
  if (order.orderType !== "delivery") return true;
  if (order.paymentMethod === "stripe_connect" && order.paymentStatus !== "paid") return false;
  if (order.paymentQrMode === "confirmed_order_5m" &&
      order.paymentStatus === "pending_verification" &&
      !String(order.paymentSlipPath || "").trim() &&
      !deliveryKitchenAdmitted(order)) return false;
  return true;
}
