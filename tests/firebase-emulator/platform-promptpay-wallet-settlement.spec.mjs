import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const project = "demo-penguin-hybrid";
const host = process.env.FIRESTORE_EMULATOR_HOST;
const port = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(host || "")?.[1];
if (process.env.GCLOUD_PROJECT !== project || !port || Number(port) > 65535) {
  throw Error("LOCAL_DEMO_FIRESTORE_REQUIRED");
}
const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { Firestore, FieldValue } = require("firebase-admin/firestore");
const { createPilotWalletRequest } = require("./platform-promptpay-wallet-request-store");
const { runDraft, readSlipFallback, finishSlipFallback } = require("./platform-promptpay-wallet-draft");
const { bankReferenceClaimIds, createClaimsInTransaction } = require("./finance-slip-claims");
const { settleDemoWalletRequest } = require("./platform-promptpay-wallet-settlement");
const db = new Firestore({
  projectId: project, host, ssl: false, preferRest: false,
  clientOptions: { universeDomain: "googleapis.com" },
});
const pilot = db.collection("platformPrivateSettings").doc("promptPayWalletPilot");
const hold = db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-10000");
const mainTenant = "demo-promptpay-wallet-pilot";
const mainReference = "00000000-0000-4000-8000-000000000100";

after(async () => { await db.terminate(); });

async function fixture({ tenantId = `demo-promptpay-wallet-${randomUUID()}`, referenceId = randomUUID() } = {}) {
  const tenant = db.collection("tenants").doc(tenantId);
  const settings = tenant.collection("settings");
  const wallet = settings.doc("lalamoveWallet");
  const active = tenant.collection("platformPromptPayWalletStateV1").doc("active");
  const request = tenant.collection("platformPromptPayWalletRequestsV1").doc(referenceId);
  const topups = tenant.collection("lalamoveWalletTopups");
  const ledger = tenant.collection("lalamoveWalletTransactions");
  const draftPointer = tenant.collection("platformPromptPayWalletDraftStateV1").doc("active");
  const drafts = db.collection("platformPromptPayWalletDraftsV1");
  const auth = { uid: `demo-owner-${randomUUID()}` };
  const now = Date.now();
  const oldHold = (await hold.get()).data();
  if (oldHold) assert.match(oldHold.tenantId, /^demo-promptpay-wallet-/);
  const batch = db.batch();
  batch.delete(hold);
  batch.delete(active);
  batch.delete(request);
  batch.delete(topups.doc(referenceId));
  batch.delete(ledger.doc(`promptpay-demo-${referenceId}`));
  batch.delete(draftPointer);
  batch.delete(drafts.doc(referenceId));
  batch.set(db.collection("users").doc(auth.uid), { active: true, role: "owner", tenantId });
  batch.set(tenant, { active: true });
  batch.set(settings.doc("lalamove"), { accountMode: "fod_central", fodCentralApproved: true });
  batch.set(wallet, { balance: 1000, currency: "THB" });
  batch.set(pilot, { enabled: true, tenantId, amountSatang: 10000 });
  batch.set(db.collection("platformPrivateSettings").doc("receiptReceiver"), {
    revision: 1,
    receiver: { accountType: "01014", accountNameTH: "fixture only", accountNumber: "0000000000",
      promptPayType: "phone", promptPayId: "0000000000" },
  });
  await batch.commit();

  const readiness = async () => ({ method: "bank_transfer", collectionEnabled: true,
    authorizedReceiptChannelReady: true });
  const created = await createPilotWalletRequest(db, auth, { referenceId, amount: "100.00" }, readiness, now);
  assert.equal(created.created, true);
  assert.equal(created.item.expiresAtMs - created.item.createdAtMs, 15 * 60_000);
  const requestBefore = (await request.get()).data();
  const evidence = {
    syntheticDemo: true, eventId: `demo-${randomUUID()}`, source: "bank_authoritative",
    paymentVerified: true, scope: "platform", currency: "THB", amountSatang: 10000,
    receiverFingerprint: requestBefore.receiverFingerprint, requestReferenceId: referenceId,
    occurredAtMs: now + 60_000, bankReferenceId: `demo-${randomUUID()}`,
    bankTransactionId: `demo-${randomUUID()}`,
  };
  const claims = bankReferenceClaimIds({ referenceId: evidence.bankReferenceId, transRef: evidence.bankTransactionId })
    .map(id => db.collection("financeSlipClaims").doc(id));
  const settle = (overrides = {}) => settleDemoWalletRequest({
    tenantId, referenceId, evidence, now: now + 120_000, ...overrides,
  });
  const createDraft = (id = referenceId) => runDraft(db, auth,
    { action: "create", referenceId: id, amount: "100.00" }, now);
  return { tenantId, referenceId, wallet, active, request, requestBefore, topups, ledger, draftPointer,
    drafts, now, auth, evidence, claims, settle, createDraft };
}

async function assertUnchanged(f, existingClaims = false) {
  const [wallet, request, topups, ledger, ...claims] = await Promise.all([
    f.wallet.get(), f.request.get(), f.topups.get(), f.ledger.get(), ...f.claims.map(ref => ref.get()),
  ]);
  assert.deepEqual(wallet.data(), { balance: 1000, currency: "THB" });
  assert.deepEqual(request.data(), f.requestBefore);
  assert.equal(topups.size, 0);
  assert.equal(ledger.size, 0);
  assert.equal(claims.filter(claim => claim.exists).length, existingClaims ? claims.length : 0);
}

test("100 THB pilot credits the demo wallet from 1000 to 1100 exactly once", async () => {
  const f = await fixture({ tenantId: mainTenant, referenceId: mainReference });
  assert.equal((await f.createDraft()).payable, false);
  const results = await Promise.all([f.settle(), f.settle(), f.settle()]);
  assert.equal(results.filter(result => result.created).length, 1);
  const [{ ledgerId, topupId, amountSatang }] = results;
  assert.equal(topupId, mainReference);
  assert.equal(amountSatang, 10000);
  assert.deepEqual(results.map(result => result.ledgerId), [ledgerId, ledgerId, ledgerId]);

  const [wallet, request, topups, ledger, draft, draftPointer, ...claims] = await Promise.all([
    f.wallet.get(), f.request.get(), f.topups.get(), f.ledger.get(), f.drafts.doc(mainReference).get(),
    f.draftPointer.get(), ...f.claims.map(ref => ref.get()),
  ]);
  assert.equal(wallet.data().balance, 1100);
  assert.equal(request.data().status, "approved");
  assert.equal(request.data().postedToRealWallet, false);
  assert.equal(request.data().postedToDemoWallet, true);
  assert.equal(draft.data().status, "settled");
  assert.equal(draft.data().postedToRealWallet, false);
  assert.equal(draftPointer.exists, false);
  assert.equal(topups.size, 1);
  assert.equal(topups.docs[0].id, mainReference);
  assert.equal(topups.docs[0].data().verificationProvider, "synthetic_demo");
  assert.equal(topups.docs[0].data().walletTransactionId, ledgerId);
  assert.equal(ledger.size, 1);
  assert.equal(ledger.docs[0].data().balanceBefore, 1000);
  assert.equal(ledger.docs[0].data().balanceAfter, 1100);
  assert.equal(ledger.docs[0].data().reference, `TOPUP:${mainReference}`);
  assert.ok(claims.every(claim => claim.data()?.recordId === mainReference));
  const rows = JSON.stringify([request.data(), topups.docs[0].data(), ledger.docs[0].data(),
    ...claims.map(claim => claim.data())]);
  for (const raw of [f.evidence.eventId, f.evidence.bankReferenceId, f.evidence.bankTransactionId]) {
    assert.equal(rows.includes(raw), false);
  }

  assert.equal((await f.settle({ now: f.now + 30 * 60_000 })).created, false);
  await assert.rejects(f.settle({ evidence: { ...f.evidence, eventId: `demo-${randomUUID()}` } }),
    /DEMO_WALLET_SETTLEMENT_CONFLICT/);
  await assert.rejects(db.runTransaction(tx => readSlipFallback(tx, db, mainTenant,
    mainReference, 10000, randomUUID())), /DRAFT_FALLBACK_NOT_AVAILABLE/);
  assert.equal((await f.wallet.get()).data().balance, 1100);
});

test("invalid proof, inactive request and wrong pilot cannot modify the wallet", async () => {
  const f = await fixture();
  await assert.rejects(f.settle({ evidence: { ...f.evidence, syntheticDemo: false } }),
    /DEMO_WALLET_SYNTHETIC_EVIDENCE_REQUIRED/);
  await assert.rejects(f.settle({ evidence: { ...f.evidence, paymentVerified: false } }), /BANK_EVIDENCE_REQUIRED/);
  await assert.rejects(f.settle({ evidence: { ...f.evidence, receiverFingerprint: "0".repeat(64) } }),
    /BANK_EVIDENCE_REQUIRED/);
  await assert.rejects(f.settle({ evidence: { ...f.evidence, amountSatang: 9999 } }), /AMOUNT_MISMATCH/);
  await assert.rejects(f.settle({ now: f.now + 15 * 60_000 }), /REQUEST_NOT_PENDING/);
  await f.active.delete();
  await assert.rejects(f.settle(), /DEMO_WALLET_REQUEST_NOT_ACTIVE/);
  await f.active.set({ referenceId: f.referenceId });
  await pilot.update({ amountSatang: 9999 });
  await assert.rejects(f.settle(), /DEMO_WALLET_PILOT_NOT_ALLOWED/);
  await pilot.update({ amountSatang: 10000 });
  await hold.update({ status: "canceled" });
  await assert.rejects(f.settle(), /AMOUNT_HOLD_MISMATCH/);
  await assertUnchanged(f);
});

test("existing shared bank claims prevent duplicate credit across settlement paths", async () => {
  const f = await fixture();
  const other = { channel: "wallet_topup", tenantId: "demo-other-finance-tenant", recordId: randomUUID() };
  await db.runTransaction(async tx => {
    createClaimsInTransaction(tx, f.claims, other, FieldValue.serverTimestamp());
  });
  await assert.rejects(f.settle(), /ALREADY_CLAIMED/);
  await assertUnchanged(f, true);
  const claims = await db.getAll(...f.claims);
  assert.ok(claims.every(claim => claim.data().tenantId === other.tenantId));
});

test("a linked slip submission or cancelled draft wins over automatic demo settlement", async () => {
  for (const status of ["slip_submitted", "canceled"]) {
    const f = await fixture();
    await f.createDraft();
    if (status === "slip_submitted") {
      await db.runTransaction(async tx => {
        const link = await readSlipFallback(tx, db, f.tenantId, f.referenceId, 10000, randomUUID());
        finishSlipFallback(tx, link, f.now + 60_000);
      });
    } else {
      await runDraft(db, f.auth, { action: "cancel", referenceId: f.referenceId }, f.now + 60_000);
    }
    await assert.rejects(f.settle(), /DEMO_WALLET_FALLBACK_CONFLICT/);
    assert.equal((await f.drafts.doc(f.referenceId).get()).data().status, status);
    await assertUnchanged(f);
  }
});

test("an unrelated active draft remains untouched", async () => {
  const f = await fixture();
  const otherRef = randomUUID();
  await f.createDraft(otherRef);
  const before = (await f.drafts.doc(otherRef).get()).data();
  assert.equal((await f.settle()).created, true);
  assert.deepEqual((await f.drafts.doc(otherRef).get()).data(), before);
  assert.equal((await f.draftPointer.get()).data().referenceId, otherRef);
});

test("settlement rejects a non-allowlisted project or a non-loopback Firestore host before processing", async () => {
  for (const [key, invalid] of [["GCLOUD_PROJECT", "demo-other"], ["FIRESTORE_EMULATOR_HOST", "localhost:8080"]]) {
    const original = process.env[key];
    process.env[key] = invalid;
    const attempt = settleDemoWalletRequest();
    process.env[key] = original;
    await assert.rejects(attempt, /LOCAL_DEMO_FIRESTORE_REQUIRED/);
  }
});
