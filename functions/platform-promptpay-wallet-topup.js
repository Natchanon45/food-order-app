"use strict";

const { onCall, HttpsError } = require("./managed-email-callable");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { readCentralReceiver } = require("./platform-receiver-schema");
const { randomUUID } = require("node:crypto");

const UID = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const TTL_MS = 20 * 60 * 1000;
const AMOUNT_HOLD_BUFFER_MS = 20 * 60 * 1000;

function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function field(id, value) {
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

function generatePromptPayPayload(promptPayId, amount) {
  const digits = String(promptPayId || "").replace(/\D/g, "");
  let tag = "01", val = "";
  if (digits.length === 10 && digits.startsWith("0")) {
    tag = "01";
    val = `0066${digits.slice(1)}`;
  } else if (digits.length === 13) {
    tag = "02";
    val = digits;
  } else {
    return "";
  }
  const merchantAccount = field("00", "A000000677010111") + field(tag, val);
  let payload = "";
  payload += field("00", "01");
  payload += field("01", "12");
  payload += field("29", merchantAccount);
  payload += field("53", "764");
  payload += field("54", Number(amount || 0).toFixed(2));
  payload += field("58", "TH");
  payload += "6304";
  return payload + crc16(payload);
}

function parseAmountSatang(amount) {
  if (typeof amount !== "string" && typeof amount !== "number") throw Error("TOPUP_AMOUNT_INVALID");
  const str = String(amount).trim();
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(str)) throw Error("TOPUP_AMOUNT_INVALID");
  const [whole, fraction = ""] = str.split(".");
  const satang = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(satang) || satang < 1000 || satang > 99999999) {
    throw Error("TOPUP_AMOUNT_INVALID");
  }
  return satang;
}

function getReceiverInfo(receiverDoc) {
  const central = readCentralReceiver(receiverDoc?.data());
  if (!central || !central.promptPayReady) {
    throw Error("PLATFORM_PROMPTPAY_RECEIVER_NOT_READY");
  }
  return {
    accountType: central.accountType,
    accountName: central.accountName,
    accountNumber: central.accountNumber,
    bankCode: central.bankCode,
    promptPayId: central.promptPayId,
    promptPayType: central.promptPayType,
    revision: central.revision,
  };
}

function tryReceiverInfo(receiverDoc) {
  try {
    return getReceiverInfo(receiverDoc);
  } catch {
    return null;
  }
}

function formatPendingRequest(request, fallbackReceiver) {
  if (!request) return null;
  const r = request.receiver || fallbackReceiver || {};
  return {
    referenceId: request.referenceId || request.id,
    amountSatang: Number(request.amountSatang || 0),
    status: request.status || "pending",
    expiresUTC: request.expiresAtMs ? new Date(request.expiresAtMs).toISOString() : null,
    receiverAccountType: r.accountType || fallbackReceiver?.accountType || "",
    receiverNumber: r.accountNumber || fallbackReceiver?.accountNumber || "",
    receiverName: r.accountName || fallbackReceiver?.accountName || "",
    promptPayType: r.promptPayType || fallbackReceiver?.promptPayType || "",
    promptPayId: r.promptPayId || fallbackReceiver?.promptPayId || "",
    linePaymentMatched: request.status === "approved" && request.postedToRealWallet === true,
    linePaymentObserved: false,
    appealStatus: null,
  };
}

function buildLineTopupEnvelope(collectionData, receiver, request, now) {
  const configured = collectionData?.configured === true;
  const collectionMethod = configured
    ? collectionData.selectedMethod
    : (receiver ? "bank_transfer" : "legacy");
  return {
    ok: true,
    paymentMethod: "line_companion",
    collectionMethod,
    available: Boolean(receiver),
    serverUTC: new Date(now).toISOString(),
    retryAfterSeconds: 0,
    appealReviewEnabled: false,
    receiver: receiver || null,
    pendingRequest: formatPendingRequest(request, receiver),
    failedRequests: [],
    item: request || null,
  };
}

async function handleWalletTopup(db, auth, input, now = Date.now()) {
  if (!auth?.uid || !UID.test(auth.uid)) throw new HttpsError("unauthenticated", "Authentication required");
  const action = String(input?.action || "").trim();
  if (!["read", "create", "cancel", "platform_list"].includes(action)) {
    throw new HttpsError("invalid-argument", "INVALID_ACTION");
  }

  const userDoc = await db.collection("users").doc(auth.uid).get();
  const profile = userDoc.data();

  if (action === "platform_list") {
    if (!profile || profile.active === false || profile.role !== "super_admin") {
      throw new HttpsError("permission-denied", "SUPER_ADMIN_REQUIRED");
    }
    const tenantsSnap = await db.collection("tenants").get();
    const batches = await Promise.all(
      tenantsSnap.docs.map(async (tenantDoc) => {
        const tenantData = tenantDoc.data() || {};
        const tenantName = String(tenantData.name || tenantData.shopName || tenantDoc.id);
        const reqsSnap = await tenantDoc.ref
          .collection("platformPromptPayWalletRequestsV1")
          .orderBy("createdAtMs", "desc")
          .limit(20)
          .get();
        return reqsSnap.docs.map((doc) => {
          const r = doc.data() || {};
          const expired = r.status === "pending" && Number(r.expiresAtMs || 0) <= now;
          return {
            id: r.id || doc.id,
            referenceId: r.referenceId || doc.id,
            tenantId: r.tenantId || tenantDoc.id,
            tenantName,
            amountSatang: Number(r.amountSatang || 0),
            amount: r.amount || ((Number(r.amountSatang || 0)) / 100).toFixed(2),
            currency: r.currency || "THB",
            status: expired ? "expired" : (r.status || "pending"),
            createdAtMs: Number(r.createdAtMs || 0),
            expiresAtMs: Number(r.expiresAtMs || 0),
            approvedAtMs: Number.isSafeInteger(r.approvedAtMs) ? r.approvedAtMs : null,
            postedToRealWallet: r.postedToRealWallet === true,
            noticeSource: r.noticeSource || null,
          };
        });
      })
    );
    const items = batches
      .flat()
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      .slice(0, 30);
    return { ok: true, items };
  }

  if (!profile || profile.active === false || !["owner", "admin"].includes(profile.role) || !UID.test(profile.tenantId || "")) {
    throw new HttpsError("permission-denied", "OWNER_OR_ADMIN_REQUIRED");
  }
  const tenantId = profile.tenantId;
  const tenantRef = db.collection("tenants").doc(tenantId);
  const requestsCol = tenantRef.collection("platformPromptPayWalletRequestsV1");
  const activeDocRef = tenantRef.collection("platformPromptPayWalletStateV1").doc("active");
  const receiverDocRef = db.collection("platformPrivateSettings").doc("receiptReceiver");
  const collectionDocRef = db.collection("platformPrivateSettings").doc("paymentCollection");
  const lalamoveSettingsRef = tenantRef.collection("settings").doc("lalamove");

  if (action === "read") {
    const [activeDoc, receiverSnap, collectionSnap] = await Promise.all([
      activeDocRef.get(),
      receiverDocRef.get(),
      collectionDocRef.get(),
    ]);
    const receiver = tryReceiverInfo(receiverSnap);
    const collectionData = collectionSnap.data() || {};
    const activeId = activeDoc.data()?.referenceId;
    if (!activeId) return buildLineTopupEnvelope(collectionData, receiver, null, now);
    const requestDoc = await requestsCol.doc(activeId).get();
    const request = requestDoc.data();
    if (!request) return buildLineTopupEnvelope(collectionData, receiver, null, now);

    if (request.status === "pending" && request.expiresAtMs <= now) {
      await requestsCol.doc(activeId).update({ status: "expired" });
      return buildLineTopupEnvelope(collectionData, receiver, { ...request, status: "expired" }, now);
    }
    return buildLineTopupEnvelope(collectionData, receiver, request, now);
  }

  if (action === "cancel") {
    const referenceId = String(input?.referenceId || "").trim();
    if (!UUID.test(referenceId)) throw new HttpsError("invalid-argument", "INVALID_REFERENCE");
    return await db.runTransaction(async tx => {
      const activeDoc = await tx.get(activeDocRef);
      if (activeDoc.data()?.referenceId !== referenceId) {
        throw new HttpsError("failed-precondition", "REQUEST_NOT_ACTIVE");
      }
      const requestDoc = await tx.get(requestsCol.doc(referenceId));
      const request = requestDoc.data();
      if (!request || request.status !== "pending") {
        throw new HttpsError("failed-precondition", "CANCEL_NOT_ALLOWED");
      }
      tx.update(requestsCol.doc(referenceId), { status: "canceled", canceledAtMs: now });
      tx.delete(activeDocRef);

      const holdRef = db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-" + request.amountSatang);
      const holdDoc = await tx.get(holdRef);
      if (holdDoc.exists && holdDoc.data()?.referenceId === referenceId) {
        tx.update(holdRef, { status: "canceled" });
      }
      return { ok: true, status: "canceled", item: { ...request, status: "canceled" } };
    });
  }

  if (action === "create") {
    const amountSatang = parseAmountSatang(input?.amount);
    const referenceId = input?.referenceId && UUID.test(input.referenceId) ? input.referenceId : randomUUID();

    return await db.runTransaction(async tx => {
      const [tenantSnap, settingsSnap, receiverSnap, collectionSnap, activeSnap] = await Promise.all([
        tx.get(tenantRef),
        tx.get(lalamoveSettingsRef),
        tx.get(receiverDocRef),
        tx.get(collectionDocRef),
        tx.get(activeDocRef),
      ]);
      const collectionData = collectionSnap.data() || {};

      if (tenantSnap.data()?.active !== true) {
        throw new HttpsError("permission-denied", "TENANT_INACTIVE");
      }
      const settings = settingsSnap.data() || {};
      if (settings.accountMode !== "fod_central" || settings.fodCentralApproved !== true) {
        throw new HttpsError("failed-precondition", "LALAMOVE_CENTRAL_NOT_APPROVED");
      }

      const receiver = getReceiverInfo(receiverSnap);
      const activeId = activeSnap.data()?.referenceId;
      if (activeId) {
        const activeRequest = (await tx.get(requestsCol.doc(activeId))).data();
        if (activeRequest && activeRequest.status === "pending" && activeRequest.expiresAtMs > now) {
          return buildLineTopupEnvelope(collectionData, receiver, activeRequest, now);
        }
      }

      // Check amount hold
      const holdRef = db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-" + amountSatang);
      const holdSnap = await tx.get(holdRef);
      const hold = holdSnap.data();
      if (hold && hold.status === "reserved" && hold.expiresAtMs > now && hold.referenceId !== referenceId) {
        throw new HttpsError("failed-precondition", "TOPUP_AMOUNT_RESERVED");
      }

      const amountNumber = (amountSatang / 100).toFixed(2);
      const qrPayload = generatePromptPayPayload(receiver.promptPayId, amountNumber);

      const newRequest = {
        id: referenceId,
        referenceId,
        tenantId,
        amountSatang,
        amount: amountNumber,
        currency: "THB",
        status: "pending",
        receiver,
        qrPayload,
        createdAtMs: now,
        expiresAtMs: now + TTL_MS,
      };

      tx.set(requestsCol.doc(referenceId), newRequest);
      tx.set(activeDocRef, { referenceId });
      tx.set(holdRef, {
        tenantId,
        referenceId,
        amountSatang,
        currency: "THB",
        status: "reserved",
        expiresAtMs: now + TTL_MS,
        blockedUntilMs: now + TTL_MS + AMOUNT_HOLD_BUFFER_MS,
      });

      return buildLineTopupEnvelope(collectionData, receiver, newRequest, now);
    });
  }
}

exports.platformPromptPayWalletTopup = onCall({ region: "asia-southeast1", timeoutSeconds: 20 }, async request => {
  const db = getFirestore();
  try {
    return await handleWalletTopup(db, request.auth, request.data);
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("platformPromptPayWalletTopup error:", error);
    throw new HttpsError("internal", error.message || "WALLET_TOPUP_FAILED");
  }
});

exports.generatePromptPayPayload = generatePromptPayPayload;
