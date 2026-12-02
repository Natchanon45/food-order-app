import { httpsCallable } from "firebase/functions";
import { functions } from "@/firebase/client";

const statuses = new Set(["pending", "recorded", "rejected", "needs_review"]);
const kinds = new Set(["platform", "delivery_daily"]);
const safeCents = value => Number.isSafeInteger(value) && value >= 0;

export function validateMerchantPaymentHistory(data, tenantId) {
  if (!tenantId || data?.source !== "firebase_m7_finance_evidence_not_stripe_settlements" ||
      data.currency !== "THB" || data.settlementSourceAvailable !== false ||
      data.readOnly !== true || data.authenticated !== true || data.tenantId !== tenantId ||
      typeof data.hasMore !== "boolean" || !Array.isArray(data.items) || data.items.length > 200 ||
      data.items.some(row => !row || row.tenantId !== tenantId || !statuses.has(row.status) ||
        !kinds.has(row.invoiceKind) || !["hybrid_invoice_proof", "legacy_delivery_revenue_share"].includes(row.sourceKind) ||
        typeof row.paymentId !== "string" || !row.paymentId ||
        row.verifiedStripeCents !== 0 || row.stripeSettled !== false || row.bankSettlementVerified !== false ||
        (row.amountCents !== null && !safeCents(row.amountCents)) || !safeCents(row.recordedCents) ||
        (row.status !== "recorded" && row.recordedCents !== 0) ||
        (row.status === "recorded" && (row.amountCents === null || row.recordedCents !== row.amountCents))))
    throw Error("M7_MERCHANT_HISTORY_UNVERIFIED");
  return { items: data.items, hasMore: data.hasMore };
}

export async function readMerchantPaymentHistory(tenantId, {status = "all", kind = "all"} = {}) {
  const {data} = await httpsCallable(functions, "getOwnM7FinanceEvidenceHistory")({status, kind});
  return validateMerchantPaymentHistory(data, tenantId);
}
