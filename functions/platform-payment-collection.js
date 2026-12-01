"use strict";

const { onCall, HttpsError } = require("./managed-email-callable");
const { getFirestore } = require("firebase-admin/firestore");
const { readCentralReceiver } = require("./platform-receiver-schema");
const receiverPolicy = require("./platform-connect-receiver-policy");

const options = { region: "asia-southeast1", timeoutSeconds: 20 };
const COLLECTION_DOC = "paymentCollection";
const RECEIVER_DOC = "receiptReceiver";
const PAIRING_DOC = "connectPairingUatV1";
const ALLOWED_METHODS = new Set(["bank_transfer", "stripe"]);

function isDeviceConnected(row, now) {
  return (
    row?.enabled === true &&
    Number.isSafeInteger(row.expiresMs) &&
    row.expiresMs > now &&
    Number.isSafeInteger(row.connectedMs)
  );
}

async function requireSuperAdmin(db, request, tx) {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication required");
  }
  const userRef = db.collection("users").doc(request.auth.uid);
  const snap = tx ? await tx.get(userRef) : await userRef.get();
  const user = snap.data();
  if (
    user?.active !== true ||
    user.role !== "super_admin" ||
    (user.emailVerificationRequired === true && request.auth.token?.email_verified !== true)
  ) {
    throw new HttpsError("permission-denied", "Superadmin required");
  }
  return request.auth.uid;
}

function buildState(collectionData, receiverSnap, pairingData, now) {
  const central = readCentralReceiver(receiverSnap?.data());
  const receiverReady = Boolean(central && central.promptPayReady);
  const currentReceiver = receiverPolicy.receiver(receiverSnap, "platform");
  const receiverPublic = receiverPolicy.view(currentReceiver, pairingData?.receiverBinding);
  const accountConfirmed = Boolean(receiverPublic.ready && receiverPublic.confirmed);
  const devices = Array.isArray(pairingData?.devices) ? pairingData.devices : [];
  const connectedDeviceCount = devices.filter((row) => isDeviceConnected(row, now)).length;
  const bankCollectionReady = Boolean(receiverReady && accountConfirmed && connectedDeviceCount > 0);

  const rawMethod = collectionData?.selectedMethod;
  const configured = collectionData?.configured === true && ALLOWED_METHODS.has(rawMethod);
  const selectedMethod = configured ? rawMethod : "legacy";
  const revision = Number.isSafeInteger(collectionData?.revision) && collectionData.revision >= 0
    ? collectionData.revision
    : 0;
  const updatedAtMs = Number.isSafeInteger(collectionData?.updatedAtMs) ? collectionData.updatedAtMs : null;

  return {
    selectedMethod,
    configured,
    revision,
    storageReady: true,
    bankCollectionReady,
    connectedDeviceCount,
    receiverReady,
    accountConfirmed,
    updatedAtMs,
  };
}

exports.getPlatformPaymentCollection = onCall(options, async (request) => {
  const db = getFirestore();
  await requireSuperAdmin(db, request);
  const now = Date.now();
  const privateCol = db.collection("platformPrivateSettings");
  const [collectionSnap, receiverSnap, pairingSnap] = await Promise.all([
    privateCol.doc(COLLECTION_DOC).get(),
    privateCol.doc(RECEIVER_DOC).get(),
    privateCol.doc(PAIRING_DOC).get(),
  ]);
  const item = buildState(collectionSnap.data(), receiverSnap, pairingSnap.data(), now);
  return { ok: true, item };
});

exports.updatePlatformPaymentCollection = onCall(options, async (request) => {
  const db = getFirestore();
  const input = request.data;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpsError("invalid-argument", "INVALID_COLLECTION_PAYLOAD");
  }
  const selectedMethod = String(input.selectedMethod || "").trim();
  const expectedRevision = input.expectedRevision;
  if (!ALLOWED_METHODS.has(selectedMethod)) {
    throw new HttpsError("invalid-argument", "INVALID_COLLECTION_METHOD");
  }
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new HttpsError("invalid-argument", "INVALID_EXPECTED_REVISION");
  }

  const now = Date.now();
  const privateCol = db.collection("platformPrivateSettings");
  const collectionRef = privateCol.doc(COLLECTION_DOC);
  const publicRef = db.collection("platformSettings").doc(COLLECTION_DOC);
  const receiverRef = privateCol.doc(RECEIVER_DOC);
  const pairingRef = privateCol.doc(PAIRING_DOC);

  const item = await db.runTransaction(async (tx) => {
    const uid = await requireSuperAdmin(db, request, tx);
    const [collectionSnap, receiverSnap, pairingSnap] = await Promise.all([
      tx.get(collectionRef),
      tx.get(receiverRef),
      tx.get(pairingRef),
    ]);
    const current = buildState(collectionSnap.data(), receiverSnap, pairingSnap.data(), now);
    if (current.revision !== expectedRevision) {
      throw new HttpsError("failed-precondition", "COLLECTION_REVISION_CONFLICT");
    }
    if (selectedMethod === "bank_transfer" && !current.bankCollectionReady) {
      throw new HttpsError("failed-precondition", "BANK_COLLECTION_NOT_READY");
    }
    const nextRevision = current.revision + 1;
    const nextDoc = {
      selectedMethod,
      configured: true,
      revision: nextRevision,
      updatedAtMs: now,
      updatedBy: uid,
    };
    tx.set(collectionRef, nextDoc);
    tx.set(publicRef, {
      selectedMethod,
      configured: true,
      revision: nextRevision,
      updatedAtMs: now,
    });
    return buildState(nextDoc, receiverSnap, pairingSnap.data(), now);
  });

  return { ok: true, item };
});
