const { onCall, HttpsError } = require("./managed-email-callable");
const { createHash } = require("node:crypto");
const { onDocumentCreated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { getMessaging } = require("firebase-admin/messaging");
const { allowManualReview } = require("./finance-manual-review-policy");
const {
  slipDecision, normalizedItems, proofBoundToOrder, proofValidForOrder, kitchenAdmitted,
} = require("./delivery-slip-policy");

const REGION = "asia-southeast1";
const MAX_AMOUNT = 1000000;
const MATCHED = "matched";
const MANUAL_STATUSES = new Set(["manual_review", "config_required", "config_invalid"]);
const REJECTED_STATUSES = new Set(["duplicate", "mismatch", "invalid", "receiver_mismatch"]);
const amountCents = value => Math.round(Number(value) * 100);
const clean = (value, limit = 120) => String(value || "").trim().slice(0, limit);

async function cashierProfile(auth, tenantId) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "AUTH_REQUIRED");
  const snapshot = await getFirestore().collection("users").doc(auth.uid).get();
  const profile = snapshot.data() || {};
  if (!snapshot.exists || profile.active === false || String(profile.tenantId || "") !== tenantId
    || !["owner", "admin", "cashier", "manager"].includes(String(profile.role || ""))) {
    throw new HttpsError("permission-denied", "CASHIER_PERMISSION_REQUIRED");
  }
  return { uid: auth.uid, email: clean(auth.token?.email || profile.email, 180), role: String(profile.role || "") };
}
async function superAdminReviewer(auth) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "AUTH_REQUIRED");
  const snapshot = await getFirestore().collection("users").doc(auth.uid).get();
  const profile = snapshot.data() || {};
  if (!snapshot.exists || profile.role !== "super_admin" || profile.active !== true) {
    throw new HttpsError("permission-denied", "SUPERADMIN_SLIP_REVIEW_ONLY");
  }
  return { uid: auth.uid, email: clean(profile.email || auth.token?.email, 180) };
}

// Technical fallback needs evidence returned by a REAL Slip2Go call, not just
// an uploaded image, a UI review flag, a configuration error or a Vision result.
function technicalDeliveryEvidence(result) {
  const primary = result?.provider === "slip2go_fallback_vision"
    ? result.primary : result;
  const evidence = {
    provider: clean(primary?.provider),
    status: clean(primary?.status),
    reason: clean(primary?.reason),
    code: clean(primary?.code, 30),
    fallbackAllowed: primary?.fallbackAllowed === true,
    amountMatched: primary?.amountMatched ?? null,
    receiverValidated: primary?.receiverValidated ?? null,
  };
  return allowManualReview({
    provider: "slip2go", status: "manual_review", proof: evidence,
  }) ? evidence : null;
}


exports.verifyDeliveryPaymentSlip = require("./retired-slip-payment").verifyDeliveryPaymentSlip;

exports.finalizeDeliveryPaymentSlip = onDocumentCreated(
  { document: "tenants/{tenantId}/orders/{orderId}", region: REGION },
  async event => {
    const order = event.data?.data();
    if (!order || order.orderType !== "delivery" || order.paymentMethod !== "promptpay") return;
    const { tenantId, orderId } = event.params;
    const db = getFirestore();
    const orderRef = db.collection("tenants").doc(tenantId).collection("orders").doc(orderId);
    const proofRef = db.collection("tenants").doc(tenantId).collection("deliverySlipChecks").doc(orderId);
    await db.runTransaction(async tx => {
      const [snapshot, proofSnap] = await Promise.all([tx.get(orderRef), tx.get(proofRef)]);
      if (!snapshot.exists || !proofSnap.exists) return;
      const current = snapshot.data() || {};
      if (["cancelled", "canceled"].includes(String(current.status || "").toLowerCase())) return;
      const proof = proofSnap.data() || {};
      if (proofValidForOrder(current, proof)) {
        // Claim is only issued by the server-side Slip2Go check, never the customer.
        tx.update(orderRef, {
          paymentStatus: "paid", paidAt: FieldValue.serverTimestamp(),
          slipCheckStatus: MATCHED,
          slipVerifiedAt: FieldValue.serverTimestamp(),
          slipVerificationProvider: "slip2go", slipVerificationStatus: MATCHED,
          paymentReviewRequired: false,
          kitchenReleasedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return;
      }
      if (current.paymentStatus === "pending_verification"
        && proof.status === "manual_review" && proof.providerAttempted === true
        && proof.manualReviewEligible === true && proofBoundToOrder(current, proof)
        && allowManualReview({ provider: "slip2go", status: "manual_review",
          proof: proof.manualReviewEvidence })) {
        tx.update(orderRef, {
          slipCheckStatus: "manual_review",
          slipVerificationProvider: clean(proof.provider || "slip2go"),
          slipVerificationStatus: "manual_review",
          paymentReviewRequired: true,
          paymentReviewReason: clean(proof.reason),
          paymentReviewPrimaryReason: clean(proof.primaryReason || ""),
          paymentReviewProviderCode: clean(proof.providerCode || "", 30),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });
  },
);

exports.approveDeliveryPaymentReview = onCall(
  { region: REGION, timeoutSeconds: 30 },
  async request => {
    const tenantId = clean(request.data?.tenantId);
    const orderId = clean(request.data?.orderId);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(tenantId)
      || !/^[A-Za-z0-9_-]{8,128}$/.test(orderId)) {
      throw new HttpsError("invalid-argument", "DELIVERY_ORDER_REQUIRED");
    }
    const actor = await superAdminReviewer(request.auth);
    const db = getFirestore();
    const orderRef = db.collection("tenants").doc(tenantId).collection("orders").doc(orderId);
    const proofRef = db.collection("tenants").doc(tenantId).collection("deliverySlipChecks").doc(orderId);
    const auditRef = db.collection("tenants").doc(tenantId).collection("deliverySlipManualReviewAudit").doc(orderId);
    let result = { alreadyPaid: false };
    await db.runTransaction(async tx => {
      const [orderSnap, proofSnap, auditSnap] = await Promise.all([
        tx.get(orderRef), tx.get(proofRef), tx.get(auditRef),
      ]);
      if (!orderSnap.exists)
        throw new HttpsError("not-found", "DELIVERY_ORDER_NOT_FOUND");
      const order = orderSnap.data() || {};
      if (order.paymentStatus === "paid") {
        result = { alreadyPaid: true };
        return;
      }
      const proof = proofSnap.data() || {};
      const technicalProof = proof.manualReviewEvidence;
      if (auditSnap.exists || !proofSnap.exists
        || ["cancelled", "canceled"].includes(String(order.status || "").toLowerCase())
        || order.orderType !== "delivery" || order.paymentMethod !== "promptpay"
        || order.paymentStatus !== "pending_verification"
        || order.paymentReviewRequired !== true
        || proof.status !== "manual_review" || proof.providerAttempted !== true
        || proof.manualReviewEligible !== true
        || !proofBoundToOrder(order, proof)
        || !allowManualReview({
          provider: "slip2go", status: "manual_review", proof: technicalProof,
        })) {
        throw new HttpsError("failed-precondition",
          "DELIVERY_MANUAL_REVIEW_NOT_ELIGIBLE");
      }
      tx.create(auditRef, {
        tenantId, orderId, kind: "slip2go_technical_fallback",
        reviewedBy: actor.uid, reviewerRole: "super_admin",
        reason: clean(technicalProof.reason), providerCode: clean(technicalProof.code, 30),
        amountCents: amountCents(order.totalAmount), reviewedAt: FieldValue.serverTimestamp(),
      });
      tx.update(orderRef, {
        paymentStatus: "paid", paidAt: FieldValue.serverTimestamp(),
        slipCheckStatus: "superadmin_approved",
        slipVerificationProvider: "superadmin_manual",
        slipVerificationStatus: "superadmin_technical_fallback",
        paymentReviewRequired: false,
        paymentReviewedByUid: actor.uid, paymentReviewedByEmail: actor.email,
        paymentReviewedByRole: "super_admin",
        paymentReviewedAt: FieldValue.serverTimestamp(),
        kitchenReleasedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    return { ok: true, tenantId, orderId, ...result };
  },
);

exports.listPlatformDeliveryManualReviews = onCall(
  { region: REGION, timeoutSeconds: 30, memory: "256MiB", cpu: "gcf_gen1", maxInstances: 2 },
  async request => {
    const tenantId = clean(request.data?.tenantId);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(tenantId))
      throw new HttpsError("invalid-argument", "TENANT_ID_REQUIRED");
    await superAdminReviewer(request.auth);
    const tenantRef = getFirestore().collection("tenants").doc(tenantId);
    const tenant = await tenantRef.get();
    if (!tenant.exists) throw new HttpsError("not-found", "TENANT_NOT_FOUND");
    const pending = await tenantRef.collection("orders")
      .where("paymentReviewRequired", "==", true).limit(51).get();
    const rows = pending.docs.slice(0, 50);
    const result = await Promise.all(rows.map(async doc => {
      const order = doc.data() || {};
      const check = await tenantRef.collection("deliverySlipChecks").doc(doc.id).get();
      const proof = check.data() || {};
      const eligible = order.paymentStatus === "pending_verification"
        && order.orderType === "delivery" && order.paymentMethod === "promptpay"
        && proof.manualReviewEligible === true && proof.providerAttempted === true
        && proof.status === "manual_review"
        && proofBoundToOrder(order, proof)
        && allowManualReview({
          provider: "slip2go", status: "manual_review",
          proof: proof.manualReviewEvidence,
        });
      const path = String(proof.slipPath || "");
      const scopedPath = path.startsWith(`tenants/${tenantId}/payment-slips/${doc.id}/`);
      return {
        id: doc.id,
        status: String(order.paymentStatus || "unknown").slice(0, 60),
        amountCents: Number.isSafeInteger(amountCents(order.totalAmount))
          && amountCents(order.totalAmount) >= 0
          ? amountCents(order.totalAmount) : null,
        eligible: eligible && scopedPath,
        reason: clean(eligible ? proof.manualReviewEvidence.reason
          : proof.reason || "technical_slip_proof_unverified"),
        providerCode: clean(eligible ? proof.manualReviewEvidence.code
          : proof.providerCode, 30),
        slipPath: eligible && path.startsWith(`tenants/${tenantId}/payment-slips/${doc.id}/`)
          ? path : "",
      };
    }));
    return { ok: true, tenantId,
      source: "server_delivery_slip_proof_and_order",
      requiresSuperAdmin: true, paymentAuthority: false,
      truncated: pending.size > rows.length, items: result };
  },
);

// Cashiers get alerts at order creation; kitchen alerts only when admitted.
exports.notifyKitchenDeliveryAdmitted = onDocumentWritten(
  { document: "tenants/{tenantId}/orders/{orderId}", region: REGION },
  async event => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    if (!kitchenAdmitted(after) || kitchenAdmitted(before)) return;
    const { tenantId, orderId } = event.params;
    const db = getFirestore();
    const snapshot = await db.collection("tenants").doc(tenantId)
      .collection("notificationTokens").where("active", "==", true).get();
    const docs = snapshot.docs.filter(doc => ["owner", "admin", "kitchen"].includes(doc.data().role));
    const tokens = docs.map(doc => doc.data().token).filter(Boolean).slice(0, 500);
    if (!tokens.length) return;
    await getMessaging().sendEachForMulticast({
      tokens,
      notification: {
        title: after.companionKitchenRelease?.status === "admitted_unverified"
          ? "มีออเดอร์ Delivery เข้าครัว (BankAlert ทดสอบ)" : "มีออเดอร์ Delivery เข้าครัว",
        body: clean(after.recipientName || "ลูกค้า") + " • " +
          Number(after.totalAmount || 0).toFixed(2) + " บาท" +
          (after.companionKitchenRelease?.status === "admitted_unverified"
            ? " • ยังไม่ยืนยันรับเงิน" : ""),
      },
      data: { type: after.companionKitchenRelease?.status==="admitted_unverified"
          ? "delivery_bankalert_kitchen_admitted_unverified" : "delivery_kitchen_admitted", tenantId, orderId },
      webpush: {
        fcmOptions: { link: "/kitchen/?order=" + encodeURIComponent(orderId) },
        notification: { icon: "/assets/images/icon-192.png", badge: "/assets/images/icon-192.png", tag: "kitchen-delivery-" + orderId, renotify: true },
      },
    });
  },
);
