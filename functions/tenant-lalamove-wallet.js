const { HttpsError, onCall } = require("./managed-email-callable");
const { walletTopupManualReviewAllowed } = require("./finance-manual-review-policy");
const { makeHistory } = require("./wallet-unified-history-policy");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { createHash, createHmac, randomUUID } = require("crypto");
const { claimRefs, legacyClaimRefs, checkClaimsInTransaction, createClaimsInTransaction } = require("./finance-slip-claims");
const { readSlipFallback, finishSlipFallback } = require("./platform-promptpay-wallet-draft");

const REGION = "asia-southeast1";

async function assertSuperAdmin(auth) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "Authentication required");
  const profile = (await getFirestore().collection("users").doc(auth.uid).get()).data();
  if (!profile || profile.active === false || profile.role !== "super_admin") {
    throw new HttpsError("permission-denied", "Super admin permission required");
  }
  return profile;
}

async function assertTenantAdmin(auth) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "Authentication required");
  const profile = (await getFirestore().collection("users").doc(auth.uid).get()).data();
  if (!profile || profile.active === false || !["owner", "admin"].includes(profile.role) || !profile.tenantId) {
    throw new HttpsError("permission-denied", "Owner or admin permission required");
  }
  return { ...profile, uid: auth.uid, tenantId: String(profile.tenantId) };
}

function mask(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const prefix = text.match(/^(?:pk|sk)_(?:test|prod)/)?.[0] || "";
  return `${prefix}••••${text.slice(-4)}`;
}

function lalamovePrefixesValid(environment, apiKey, apiSecret) {
  const env = environment === "production" ? "production" : "sandbox";
  const keyPrefix = env === "production" ? "pk_prod" : "pk_test";
  const secretPrefix = env === "production" ? "sk_prod" : "sk_test";
  return Boolean(apiKey && apiSecret && String(apiKey).startsWith(keyPrefix) && String(apiSecret).startsWith(secretPrefix));
}

async function lalamoveRequest(credentials, method = "GET", path = "/v3/cities") {
  const environment = credentials.environment === "production" ? "production" : "sandbox";
  const apiKey = String(credentials.apiKey || "");
  const apiSecret = String(credentials.apiSecret || "");
  if (!apiKey || !apiSecret) return { ok: false, status: 0, message: "LALAMOVE_CREDENTIALS_REQUIRED", requestId: randomUUID() };
  const host = environment === "production" ? "https://rest.lalamove.com" : "https://rest.sandbox.lalamove.com";
  const timestamp = String(Date.now());
  const raw = `${timestamp}\r\n${method}\r\n${path}\r\n\r\n`;
  const signature = createHmac("sha256", apiSecret).update(raw).digest("hex");
  const requestId = randomUUID();
  try {
    const response = await fetch(host + path, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `hmac ${apiKey}:${timestamp}:${signature}`,
        Market: "TH",
        "Request-ID": requestId,
      },
      signal: AbortSignal.timeout(12000),
    });
    const json = await response.json().catch(() => ({}));
    const first = Array.isArray(json?.errors) ? json.errors[0] || {} : {};
    const message = String(json?.message || [first.id, first.message, first.detail].filter(Boolean).join(" "));
    return { ok: response.ok, status: response.status, message, requestId: String(json?.meta?.requestId || requestId) };
  } catch (error) {
    console.warn("LALAMOVE_TENANT_REQUEST_FAILED", environment, path, requestId, error?.message || error);
    return { ok: false, status: 0, message: "LALAMOVE_CONNECTION_FAILED", requestId };
  }
}

async function tenantRef(tenantId) {
  const id = String(tenantId || "").trim();
  if (!id) throw new HttpsError("invalid-argument", "Tenant ID is required");
  const ref = getFirestore().collection("tenants").doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "TENANT_NOT_FOUND");
  return ref;
}

function dateValue(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return null;
}

function money(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function accountStatus(data = {}, platformReady = false) {
  const mode = ["disabled", "fod_central", "partner"].includes(String(data.accountMode || ""))
    ? String(data.accountMode)
    : "disabled";
  const approved = data.fodCentralApproved === true;
  const tenantVerified = Boolean(data.tenantConnectionVerifiedAt || data.connectionVerifiedAt);
  return {
    accountMode: mode,
    fodCentralApproved: approved,
    tenantConnectionVerified: tenantVerified,
    available: mode === "fod_central" ? approved && platformReady : mode === "partner" && tenantVerified,
  };
}

async function platformLalamoveStatus() {
  const snapshot = await getFirestore().collection("platformPrivateSettings").doc("lalamove").get();
  const data = snapshot.data() || {};
  const environment = data.environment === "production" ? "production" : "sandbox";
  const apiKey = String(data.apiKey || "");
  const apiSecret = String(data.apiSecret || "");
  const ready = Boolean(apiKey && apiSecret && lalamovePrefixesValid(environment, apiKey, apiSecret) && data.connectionVerifiedAt);
  return { ready, environment, apiKey, apiSecret };
}

async function platformReady() {
  return (await platformLalamoveStatus()).ready;
}

async function tenantLalamoveStatus(ref) {
  const [publicSnapshot, privateSnapshot, platform] = await Promise.all([
    ref.collection("settings").doc("lalamove").get(),
    ref.collection("privateSettings").doc("lalamove").get(),
    platformLalamoveStatus(),
  ]);
  const publicData = publicSnapshot.data() || {};
  const privateData = privateSnapshot.data() || {};
  const mode = ["disabled", "fod_central", "partner"].includes(String(publicData.accountMode || ""))
    ? String(publicData.accountMode) : "disabled";
  const environment = privateData.environment === "production" ? "production" : "sandbox";
  const apiKey = String(privateData.apiKey || "");
  const apiSecret = String(privateData.apiSecret || "");
  const verifiedAt = privateData.connectionVerifiedAt || publicData.tenantConnectionVerifiedAt || null;
  const tenantReady = mode === "partner"
    && lalamovePrefixesValid(environment, apiKey, apiSecret)
    && Boolean(verifiedAt);
  const centralApproved = publicData.fodCentralApproved === true;
  const available = mode === "partner"
    ? tenantReady
    : mode === "fod_central" && centralApproved && platform.ready;
  return {
    storageReady: true,
    configured: publicSnapshot.exists || privateSnapshot.exists,
    legacyCentral: false,
    accountMode: mode === "partner" ? "tenant" : mode,
    effectiveMode: available ? (mode === "partner" ? "tenant" : mode) : "disabled",
    available,
    environment: mode === "partner" ? environment : platform.environment,
    tenantApiKeyConfigured: Boolean(apiKey),
    tenantApiKeyMasked: mask(apiKey),
    tenantApiSecretConfigured: Boolean(apiSecret),
    tenantApiSecretMasked: mask(apiSecret),
    tenantConnectionVerified: Boolean(verifiedAt),
    tenantConnectionVerifiedAt: dateValue(verifiedAt),
    tenantReady,
    fodCentralApproved: centralApproved,
    fodCentralApprovedAt: dateValue(publicData.fodCentralApprovedAt),
    platformReady: platform.ready,
    platformApiKeyConfigured: centralApproved && Boolean(platform.apiKey),
    platformApiKeyMasked: centralApproved ? mask(platform.apiKey) : "",
    platformApiSecretConfigured: centralApproved && Boolean(platform.apiSecret),
    platformApiSecretMasked: centralApproved ? mask(platform.apiSecret) : "",
  };
}

async function slipDestination() {
  const snapshot = await getFirestore().collection("platformPrivateSettings").doc("receiptReceiver").get();
  const receiver = require("./platform-receiver-schema").readCentralReceiver(snapshot.data());
  return {configured:Boolean(receiver),accountType:receiver?.accountType||"",
    accountTypeLabel:receiver?.accountType||"",accountName:receiver?.accountName||"",
    accountNameTH:receiver?.accountName||"",accountNameEN:"",accountNumber:receiver?.accountNumber||""};
}

function transactionPayload(doc) {
  const row = doc.data() || {};
  return {
    id: doc.id,
    type: String(row.type || "adjustment"),
    direction: String(row.direction || "credit"),
    amount: money(row.amount),
    balanceBefore: money(row.balanceBefore),
    balanceAfter: money(row.balanceAfter),
    currency: String(row.currency || "THB"),
    orderId: String(row.orderId || ""),
    lalamoveOrderId: String(row.lalamoveOrderId || ""),
    quotationId: String(row.quotationId || ""),
    reference: String(row.reference || ""),
    note: String(row.note || ""),
    createdAt: dateValue(row.createdAt),
  };
}

function topupPayload(doc) {
  const row = doc.data() || {};
  return {
    id: doc.id,
    amount: money(row.amount),
    currency: String(row.currency || "THB"),
    paymentChannel: String(row.paymentChannel || ""),
    destination: row.destination && typeof row.destination === "object" ? row.destination : {},
    status: String(row.status || "pending"),
    verificationProvider: String(row.verificationProvider || ""),
    verificationStatus: String(row.verificationStatus || ""),
    slip2GoReferenceId: String(row.slip2GoReferenceId || ""),
    slip2GoTransRef: String(row.slip2GoTransRef || ""),
    walletTransactionId: String(row.walletTransactionId || ""),
    reviewNote: String(row.reviewNote || ""),
    submittedAt: dateValue(row.createdAt || row.submittedAt),
    reviewedAt: dateValue(row.reviewedAt),
    ocr: row.ocr && typeof row.ocr === "object" ? row.ocr : null,
    slip: row.slip && typeof row.slip === "object" ? row.slip : {},
  };
}

async function walletSummary(ref, transactionLimit = 50, topupLimit = 50, focusTopupId = "") {
  const [walletSnapshot, transactionsSnapshot, topupsSnapshot, lalamoveSnapshot, ready, destination, tenantStatus] = await Promise.all([
    ref.collection("settings").doc("lalamoveWallet").get(),
    ref.collection("lalamoveWalletTransactions").orderBy("createdAt", "desc").limit(transactionLimit).get(),
    ref.collection("lalamoveWalletTopups").orderBy("createdAt", "desc").limit(topupLimit).get(),
    ref.collection("settings").doc("lalamove").get(),
    platformReady(),
    slipDestination(),
    tenantLalamoveStatus(ref),
  ]);
  const wallet = walletSnapshot.data() || {};
  const topups = topupsSnapshot.docs.map(topupPayload);
  if(focusTopupId && !topups.some(item=>item.id===focusTopupId)){
    // Deep link ID is never used as a query filter across tenants; retrieve
    // only the exact record inside the already authorized tenant namespace.
    const item=await ref.collection("lalamoveWalletTopups").doc(focusTopupId).get();
    if(item.exists)topups.push(topupPayload(item));
  }
  const transactions=transactionsSnapshot.docs.map(transactionPayload);
  // A shop can have >50 delivery debits since its last real Wallet credit.
  // Load the exact referenced old credit receipts from the SAME Tenant before
  // labeling an approved topup as ledger-backed. Never assume approved is
  // proof of money, and never scan Stripe Sandbox or other Tenants.
  const recentIds=new Set(transactions.map(entry=>entry.id));
  const olderCreditIds=[...new Set(topups
    .filter(item=>item.status==="approved" &&
      /^[A-Za-z0-9_-]{8,128}$/.test(item.walletTransactionId||"") &&
      !recentIds.has(item.walletTransactionId))
    .map(item=>item.walletTransactionId))].slice(0,topupLimit+1);
  const olderCreditDocs=await Promise.all(olderCreditIds.map(id=>
    ref.collection("lalamoveWalletTransactions").doc(id).get()));
  const olderCreditProofs=olderCreditDocs.filter(doc=>doc.exists).map(transactionPayload);
  const account = accountStatus(lalamoveSnapshot.data() || {}, ready);
  const topupAllowed = tenantStatus.accountMode === "fod_central" && tenantStatus.fodCentralApproved === true;
  return {
    storageReady: true,
    balance: money(wallet.balance),
    currency: String(wallet.currency || "THB"),
    creditPolicy: { unit: "credit", thbPerCredit: 1, creditsPerThb: 1, cashOutAllowed: false },
    transactions,
    topups,
    topupHistory: makeHistory(topups,[...transactions,...olderCreditProofs],ref.id),
    topupHistoryOrigin: "firebase_real_wallet_only",
    topup: {
      storageReady: true,
      allowed: topupAllowed,
      destination,
      items: topups,
    },
    ...account,
  };
}

exports.updateTenantLalamoveApproval = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  const ref = await tenantRef(request.data?.tenantId);
  const approved = request.data?.approved === true;
  await ref.collection("settings").doc("lalamove").set({
    fodCentralApproved: approved,
    fodCentralApprovedBy: request.auth.uid,
    fodCentralApprovedByEmail: request.auth.token?.email || "",
    fodCentralApprovedAt: approved ? FieldValue.serverTimestamp() : null,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  const snapshot = await ref.collection("settings").doc("lalamove").get();
  return { ok: true, item: accountStatus(snapshot.data() || {}, await platformReady()) };
});

exports.getTenantLalamoveWallet = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  const ref = await tenantRef(request.data?.tenantId);
  const topupId=String(request.data?.topupId||"");
  if(topupId && !/^[A-Za-z0-9_-]{8,128}$/.test(topupId))
    throw new HttpsError("invalid-argument","WALLET_FOCUS_ID_INVALID");
  return { item: await walletSummary(ref,50,50,topupId) };
});

exports.reviewTenantLalamoveWalletTopup = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  const tenantId = String(request.data?.tenantId || "").trim();
  const topupId = String(request.data?.topupId || "").trim();
  const action = String(request.data?.action || "").trim().toLowerCase();
  const note = String(request.data?.note || "").trim().slice(0, 1000);
  if (!tenantId || !topupId) throw new HttpsError("invalid-argument", "Top-up reference is required");
  if (!["approve", "reject"].includes(action)) throw new HttpsError("invalid-argument", "FOD_WALLET_TOPUP_REVIEW_ACTION_INVALID");
  if (action === "reject" && !note) throw new HttpsError("invalid-argument", "FOD_WALLET_TOPUP_REVIEW_NOTE_REQUIRED");

  const ref = await tenantRef(tenantId);
  const db = getFirestore();
  const topupRef = ref.collection("lalamoveWalletTopups").doc(topupId);
  const walletRef = ref.collection("settings").doc("lalamoveWallet");

  const result = await db.runTransaction(async transaction => {
    const topupSnapshot = await transaction.get(topupRef);
    if (!topupSnapshot.exists) throw new HttpsError("not-found", "FOD_WALLET_TOPUP_NOT_FOUND");
    const topup = topupSnapshot.data() || {};
    if (String(topup.status || "pending") !== "pending") {
      throw new HttpsError("already-exists", "FOD_WALLET_TOPUP_ALREADY_REVIEWED");
    }

    let walletTransactionId = "";
    if (action === "approve") {
      // Latest Source appeal flow requires verified bank transaction identity.
      // PENGUIN has not ported a bank-authoritative reconciliation writer.
      // A typed note alone cannot prove that money arrived or was not used.
      if(String(topup.verificationStatus||"")==="appeal_pending")
        throw new HttpsError("failed-precondition","WALLET_APPEAL_BANK_EVIDENCE_REQUIRED");
      if (!walletTopupManualReviewAllowed({ ...topup, status: "pending" })) {
        throw new HttpsError("failed-precondition", "SLIP_MANUAL_REVIEW_NOT_ELIGIBLE");
      }
      const amount = money(topup.amount);
      if (!(amount > 0)) throw new HttpsError("failed-precondition", "FOD_WALLET_AMOUNT_INVALID");
      const walletSnapshot = await transaction.get(walletRef);
      const before = money(walletSnapshot.data()?.balance);
      const after = money(before + amount);
      walletTransactionId = randomUUID();
      const ledgerRef = ref.collection("lalamoveWalletTransactions").doc(walletTransactionId);
      transaction.set(walletRef, {
        balance: after,
        currency: "THB",
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      transaction.set(ledgerRef, {
        type: "topup",
        direction: "credit",
        amount,
        balanceBefore: before,
        balanceAfter: after,
        currency: "THB",
        reference: `TOPUP:${topupId}`,
        note: note || "Approved LUKKAJA Wallet top-up",
        metadata: { topupId },
        createdBy: request.auth.uid,
        createdByEmail: request.auth.token?.email || "",
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    transaction.set(topupRef, {
      status: action === "approve" ? "approved" : "rejected",
      walletTransactionId: walletTransactionId || null,
      reviewedBy: request.auth.uid,
      reviewedByEmail: request.auth.token?.email || "",
      reviewedAt: FieldValue.serverTimestamp(),
      reviewNote: note || null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { walletTransactionId };
  });

  return {
    ok: true,
    walletTransactionId: result.walletTransactionId,
    item: await walletSummary(ref, 20, 50),
  };
});


function cleanCredential(value, max = 512) {
  const text = String(value || "").trim();
  if (text.length > max) throw new HttpsError("invalid-argument", "LALAMOVE_CREDENTIAL_TOO_LONG");
  return text;
}

function topupDedupeRef(db, type, value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const digest = type === "hash" ? raw : createHash("sha256").update(raw).digest("hex");
  return db.collection("lalamoveWalletTopupDedupe").doc(`${type}_${digest}`);
}

function topupDedupeRefs(db, { sha256 = "", referenceId = "", transRef = "" } = {}) {
  return [
    topupDedupeRef(db, "hash", sha256),
    topupDedupeRef(db, "reference", referenceId),
    topupDedupeRef(db, "trans", transRef),
  ].filter(Boolean);
}

async function deleteStoragePath(path) {
  const value = String(path || "").trim();
  if (!value) return;
  try {
    await getStorage().bucket().file(value).delete({ ignoreNotFound: true });
  } catch (error) {
    console.warn("LALAMOVE_TOPUP_STORAGE_DELETE_FAILED", value, error?.message || error);
  }
}

exports.getTenantLalamoveSettings = onCall({ region: REGION }, async request => {
  const profile = await assertTenantAdmin(request.auth);
  const ref = await tenantRef(profile.tenantId);
  return { item: await tenantLalamoveStatus(ref) };
});

exports.updateTenantLalamoveSettings = onCall({ region: REGION }, async request => {
  const profile = await assertTenantAdmin(request.auth);
  const ref = await tenantRef(profile.tenantId);
  const data = request.data || {};
  const requestedMode = String(data.accountMode || "").trim().toLowerCase();
  if (!["disabled", "tenant", "fod_central"].includes(requestedMode)) {
    throw new HttpsError("invalid-argument", "TENANT_LALAMOVE_ACCOUNT_MODE_INVALID");
  }
  const mode = requestedMode === "tenant" ? "partner" : requestedMode;
  const environment = data.environment === "production" ? "production"
    : data.environment === "sandbox" ? "sandbox" : "sandbox";
  const privateRef = ref.collection("privateSettings").doc("lalamove");
  const publicRef = ref.collection("settings").doc("lalamove");
  const [privateSnapshot, publicSnapshot] = await Promise.all([privateRef.get(), publicRef.get()]);
  const currentPrivate = privateSnapshot.data() || {};
  const currentPublic = publicSnapshot.data() || {};
  const incomingKey = cleanCredential(data.apiKey);
  const incomingSecret = cleanCredential(data.apiSecret);
  const nextKey = data.clearApiKey === true ? "" : (incomingKey || String(currentPrivate.apiKey || ""));
  const nextSecret = data.clearApiSecret === true ? "" : (incomingSecret || String(currentPrivate.apiSecret || ""));
  const currentEnvironment = currentPrivate.environment === "production" ? "production" : "sandbox";
  const changed = environment !== currentEnvironment
    || nextKey !== String(currentPrivate.apiKey || "")
    || nextSecret !== String(currentPrivate.apiSecret || "");
  const now = FieldValue.serverTimestamp();
  const batch = getFirestore().batch();
  batch.set(privateRef, {
    environment,
    apiKey: nextKey,
    apiSecret: nextSecret,
    ...(changed ? { connectionVerifiedAt: null } : {}),
    updatedBy: profile.uid,
    updatedByEmail: profile.email || request.auth.token?.email || "",
    updatedAt: now,
  }, { merge: true });
  batch.set(publicRef, {
    accountMode: mode,
    ...(changed ? { tenantConnectionVerifiedAt: null } : {}),
    tenantEnvironment: environment,
    tenantApiKeyConfigured: Boolean(nextKey),
    tenantApiKeyMasked: mask(nextKey),
    tenantApiSecretConfigured: Boolean(nextSecret),
    tenantApiSecretMasked: mask(nextSecret),
    updatedBy: profile.uid,
    updatedByEmail: profile.email || request.auth.token?.email || "",
    updatedAt: now,
    ...(Object.prototype.hasOwnProperty.call(currentPublic, "fodCentralApproved")
      ? {} : { fodCentralApproved: false }),
  }, { merge: true });
  await batch.commit();
  return { item: await tenantLalamoveStatus(ref) };
});

exports.testTenantLalamoveConnection = onCall({ region: REGION, timeoutSeconds: 20 }, async request => {
  const profile = await assertTenantAdmin(request.auth);
  const ref = await tenantRef(profile.tenantId);
  const publicRef = ref.collection("settings").doc("lalamove");
  const privateRef = ref.collection("privateSettings").doc("lalamove");
  const [publicSnapshot, privateSnapshot] = await Promise.all([publicRef.get(), privateRef.get()]);
  const publicData = publicSnapshot.data() || {};
  const privateData = privateSnapshot.data() || {};
  if (String(publicData.accountMode || "") !== "partner") {
    throw new HttpsError("failed-precondition", "TENANT_LALAMOVE_ACCOUNT_MODE_REQUIRED");
  }
  const environment = privateData.environment === "production" ? "production" : "sandbox";
  const apiKey = String(privateData.apiKey || "");
  const apiSecret = String(privateData.apiSecret || "");
  if (!lalamovePrefixesValid(environment, apiKey, apiSecret)) {
    const batch = getFirestore().batch();
    batch.set(privateRef, { connectionVerifiedAt: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    batch.set(publicRef, { tenantConnectionVerifiedAt: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await batch.commit();
    throw new HttpsError("failed-precondition", "LALAMOVE_CREDENTIAL_PREFIX_MISMATCH");
  }
  const result = await lalamoveRequest({ environment, apiKey, apiSecret });
  if (!result.ok) {
    const batch = getFirestore().batch();
    batch.set(privateRef, { connectionVerifiedAt: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    batch.set(publicRef, { tenantConnectionVerifiedAt: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await batch.commit();
    throw new HttpsError("unavailable", result.message || "LALAMOVE_CONNECTION_FAILED", {
      providerStatus: result.status,
      requestId: result.requestId,
    });
  }
  const verifiedAt = new Date();
  const batch = getFirestore().batch();
  batch.set(privateRef, {
    connectionVerifiedAt: verifiedAt,
    updatedBy: profile.uid,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  batch.set(publicRef, {
    tenantConnectionVerifiedAt: verifiedAt,
    updatedBy: profile.uid,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await batch.commit();
  return { ok: true, requestId: result.requestId, item: await tenantLalamoveStatus(ref) };
});

exports.getOwnTenantLalamoveWallet = onCall({ region: REGION }, async request => {
  const profile = await assertTenantAdmin(request.auth);
  const ref = await tenantRef(profile.tenantId);
  return { item: await walletSummary(ref, 20, 50) };
});


exports.submitTenantLalamoveWalletTopup = require("./retired-slip-payment").submitTenantLalamoveWalletTopup;

exports.deleteTenantLalamoveWalletTopup = onCall({ region: REGION }, async request => {
  const profile = await assertTenantAdmin(request.auth);
  const ref = await tenantRef(profile.tenantId);
  const topupId = String(request.data?.topupId || "").trim();
  if (!topupId) throw new HttpsError("invalid-argument", "FOD_WALLET_TOPUP_REFERENCE_REQUIRED");
  const topupRef = ref.collection("lalamoveWalletTopups").doc(topupId);
  const snapshot = await topupRef.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "FOD_WALLET_TOPUP_NOT_FOUND");
  const row = snapshot.data() || {};
  if (String(row.status || "pending") !== "pending") {
    throw new HttpsError("failed-precondition", "FOD_WALLET_TOPUP_ALREADY_REVIEWED");
  }
  const db = getFirestore();
  const dedupeRefs = topupDedupeRefs(db, {
    sha256: row.slipSha256 || row.slip?.sha256 || "",
    referenceId: row.slip2GoReferenceId || "",
    transRef: row.slip2GoTransRef || "",
  });
  const batch = db.batch();
  batch.delete(topupRef);
  dedupeRefs.forEach(documentRef => batch.delete(documentRef));
  await batch.commit();
  await deleteStoragePath(row.slip?.path || "");
  return { ok: true, topupId, wallet: await walletSummary(ref, 20, 50) };
});
