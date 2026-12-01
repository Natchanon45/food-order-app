"use strict";

const { createHash } = require("node:crypto");
const { FieldValue, Firestore } = require("firebase-admin/firestore");
const { bankReferenceClaimIds, createClaimsInTransaction } = require("./finance-slip-claims");
const { PILOT_TTL } = require("./platform-promptpay-wallet-request-policy");
const { preflight } = require("./platform-promptpay-wallet-reconciliation-policy");

const PROJECT = "demo-penguin-hybrid";
const TENANT = /^[A-Za-z0-9_-]{3,128}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const FIXTURE_ID = /^demo-[A-Za-z0-9_-]{1,100}$/;
const loopback = /^127\.0\.0\.1:([1-9]\d{0,4})$/;

function emulatorHost() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const port = loopback.exec(host || "")?.[1];
  if (process.env.GCLOUD_PROJECT !== PROJECT || !port || Number(port) > 65535) {
    throw Error("LOCAL_DEMO_FIRESTORE_REQUIRED");
  }
  return host;
}

function evidenceFingerprint(evidence, tenantId, referenceId) {
  if (evidence?.syntheticDemo !== true || typeof evidence.eventId !== "string" || !FIXTURE_ID.test(evidence.eventId) ||
      evidence.requestReferenceId !== referenceId || !Number.isSafeInteger(evidence.amountSatang) ||
      !Number.isSafeInteger(evidence.occurredAtMs) ||
      ![evidence.bankReferenceId, evidence.bankTransactionId].some(id => id !== undefined) ||
      [evidence.bankReferenceId, evidence.bankTransactionId].some(id =>
        id !== undefined && (typeof id !== "string" || !FIXTURE_ID.test(id)))) {
    throw Error("DEMO_WALLET_SYNTHETIC_EVIDENCE_REQUIRED");
  }
  const claimIds = bankReferenceClaimIds({
    referenceId: evidence.bankReferenceId, transRef: evidence.bankTransactionId,
  });
  const hash = createHash("sha256").update(JSON.stringify([
    "promptpay-wallet-demo-v1", tenantId, referenceId, evidence.eventId,
    evidence.source, evidence.paymentVerified, evidence.scope, evidence.currency,
    evidence.receiverFingerprint, evidence.amountSatang, evidence.occurredAtMs, claimIds,
  ])).digest("hex");
  return { claimIds, hash };
}

function draftCanSettle(draft, draftPointer, request) {
  const pointerMatches = draftPointer?.referenceId === request.id;
  if (!draft && !pointerMatches) return false;
  if (!pointerMatches || !draft || draft.id !== request.id || draft.tenantId !== request.tenantId ||
      draft.status !== "draft" || draft.currency !== "THB" || draft.amountSatang !== request.amountSatang ||
      draft.payable !== false || draft.postedToRealWallet !== false) {
    throw Error("DEMO_WALLET_FALLBACK_CONFLICT");
  }
  return true;
}

// Internal emulator exercise only. The caller cannot supply an Admin SDK client
// or use a deployed callable to submit evidence. Explicit host and project bind
// all canonical wallet schema writes below to the local demo database.
async function settleDemoWalletRequest({ tenantId, referenceId, evidence, now = Date.now() } = {}) {
  const host = emulatorHost();
  if (typeof tenantId !== "string" || !TENANT.test(tenantId) ||
      typeof referenceId !== "string" || !UUID.test(referenceId) || !Number.isSafeInteger(now)) {
    throw Error("DEMO_WALLET_REQUEST_INVALID");
  }
  const { claimIds, hash } = evidenceFingerprint(evidence, tenantId, referenceId);
  const db = new Firestore({
    projectId: PROJECT, host, ssl: false, preferRest: false,
    clientOptions: { universeDomain: "googleapis.com" },
  });
  try {
    const tenant = db.collection("tenants").doc(tenantId);
    const pilot = db.collection("platformPrivateSettings").doc("promptPayWalletPilot");
    const settings = tenant.collection("settings").doc("lalamove");
    const active = tenant.collection("platformPromptPayWalletStateV1").doc("active");
    const request = tenant.collection("platformPromptPayWalletRequestsV1").doc(referenceId);
    const wallet = tenant.collection("settings").doc("lalamoveWallet");
    const topup = tenant.collection("lalamoveWalletTopups").doc(referenceId);
    const ledgerId = `promptpay-demo-${referenceId}`;
    const ledger = tenant.collection("lalamoveWalletTransactions").doc(ledgerId);
    const draft = db.collection("platformPromptPayWalletDraftsV1").doc(referenceId);
    const draftPointer = tenant.collection("platformPromptPayWalletDraftStateV1").doc("active");
    const claims = claimIds.map(id => db.collection("financeSlipClaims").doc(id));

    return await db.runTransaction(async tx => {
      const [pilotDoc, tenantDoc, settingsDoc, activeDoc, requestDoc, walletDoc, topupDoc,
        ledgerDoc, draftDoc, draftPointerDoc, ...claimDocs] = await tx.getAll(
        pilot, tenant, settings, active, request, wallet, topup, ledger, draft, draftPointer, ...claims,
      );
      const config = pilotDoc.data();
      const row = requestDoc.data();
      const tenantSettings = settingsDoc.data();
      if (config?.enabled !== true || config.tenantId !== tenantId ||
          !Number.isSafeInteger(config.amountSatang) || config.amountSatang < 1000 ||
          config.amountSatang > 99999999 || tenantDoc.data()?.active !== true ||
          tenantSettings?.accountMode !== "fod_central" || tenantSettings.fodCentralApproved !== true ||
          row?.id !== referenceId || row.tenantId !== tenantId || row.amountSatang !== config.amountSatang ||
          !Number.isSafeInteger(row.createdAtMs) || !Number.isSafeInteger(row.expiresAtMs) ||
          row.expiresAtMs - row.createdAtMs !== PILOT_TTL || row.postedToRealWallet !== false) {
        throw Error("DEMO_WALLET_PILOT_NOT_ALLOWED");
      }

      if (row.postedToDemoWallet === true) {
        if (row.status !== "approved" || row.settlementFingerprint !== hash ||
            row.walletTransactionId !== ledgerId || topupDoc.data()?.walletTransactionId !== ledgerId ||
            topupDoc.data()?.syntheticDemo !== true || ledgerDoc.data()?.syntheticDemo !== true ||
            ledgerDoc.data()?.reference !== `TOPUP:${referenceId}` ||
            claimDocs.some(doc => doc.data()?.tenantId !== tenantId || doc.data()?.recordId !== referenceId ||
              doc.data()?.channel !== "wallet_topup")) {
          throw Error("DEMO_WALLET_SETTLEMENT_CONFLICT");
        }
        return { created: false, topupId: referenceId, ledgerId, amountSatang: row.amountSatang };
      }

      if (activeDoc.data()?.referenceId !== referenceId) throw Error("DEMO_WALLET_REQUEST_NOT_ACTIVE");
      const hold = db.collection("platformPromptPayWalletAmountHoldsV1").doc(`THB-${config.amountSatang}`);
      const result = preflight({
        request: row, hold: (await tx.get(hold)).data(), evidence,
        existingClaimIds: claimDocs.filter(doc => doc.exists).map(doc => doc.id),
        existingTopup: topupDoc.exists, existingLedger: ledgerDoc.exists, wallet: walletDoc.data(), now,
      });
      if (!result.eligible) throw Error(result.reason);
      const settleDraft = draftCanSettle(draftDoc.data(), draftPointerDoc.data(), row);
      const amount = result.amountSatang / 100;
      const updatedAt = FieldValue.serverTimestamp();

      tx.update(wallet, { balance: result.balanceAfterSatang / 100, updatedAt });
      tx.create(topup, {
        amount, currency: "THB", paymentChannel: "bank_transfer", status: "approved",
        verificationProvider: "synthetic_demo", verificationStatus: "matched",
        walletTransactionId: ledgerId, reviewedBy: "system:synthetic-demo",
        reviewedAt: updatedAt, createdAt: updatedAt, updatedAt, syntheticDemo: true,
      });
      tx.create(ledger, {
        amount, currency: "THB", type: "topup", direction: "credit", reference: `TOPUP:${referenceId}`,
        balanceBefore: result.balanceBeforeSatang / 100, balanceAfter: result.balanceAfterSatang / 100,
        metadata: { topupId: referenceId }, createdBy: "system:synthetic-demo",
        createdAt: updatedAt, syntheticDemo: true,
      });
      tx.update(request, {
        status: "approved", approvedAtMs: now, postedToDemoWallet: true,
        settlementFingerprint: hash, walletTransactionId: ledgerId,
      });
      createClaimsInTransaction(tx, claims, { channel: "wallet_topup", tenantId, recordId: referenceId }, updatedAt);
      if (settleDraft) {
        tx.update(draft, { status: "settled", settledAtMs: now, postedToDemoWallet: true });
        tx.delete(draftPointer);
      }
      return { created: true, topupId: referenceId, ledgerId, amountSatang: result.amountSatang };
    });
  } finally {
    await db.terminate();
  }
}

module.exports = { settleDemoWalletRequest };
