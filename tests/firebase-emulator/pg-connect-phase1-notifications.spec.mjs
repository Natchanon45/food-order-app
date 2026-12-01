import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";

const projectId = "demo-penguin-hybrid";
const emulatorPort = /^127\.0\.0\.1:(\d{1,5})$/.exec(process.env.FIRESTORE_EMULATOR_HOST || "");
if (process.env.GCLOUD_PROJECT !== projectId || !emulatorPort ||
    Number(emulatorPort[1]) < 1 || Number(emulatorPort[1]) > 65535) {
  throw new Error("PG Connect smoke test requires the local Firestore Emulator and demo-penguin-hybrid");
}
process.env.METADATA_SERVER_DETECTION = "none";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { initializeApp, deleteApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { _privateForTests: telegram } = require("./platform-telegram-finance-events");
const { _privateForTests: notify } = require("./lk-shop-notifications");
const { roomKey } = require("./lk-shop-policy");
const { walletNoticeKind } = await import("../../react-app/src/data/platformWalletNoticePolicy.mjs");

function bangkokDateKey(value) {
  const date = new Date(typeof value?.toMillis === "function" ? value.toMillis() : value);
  return Number.isNaN(date.getTime()) ? "" :
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(date);
}

test("committed demo top-up, wallet badge, Telegram outbox and PG Notify inbox", async t => {
  const app = initializeApp({ projectId });
  const db = getFirestore(app);
  const fixtureId = randomUUID();
  const scopedFixture = process.env.PG_CONNECT_DEMO_NOTICE_TOPUP;
  const fixture = scopedFixture ? /^([\w-]{4,128})\/([\w-]{8,128})$/.exec(scopedFixture) : null;
  assert.ok(!scopedFixture || fixture, "expected PG_CONNECT_DEMO_NOTICE_TOPUP=tenantId/topupId");
  const tenantId = fixture?.[1] || "demo-notification-" + fixtureId;
  const topupId = fixture?.[2] || fixtureId;
  const tenant = db.collection("tenants").doc(tenantId);
  const topups = tenant.collection("lalamoveWalletTopups");
  const syntheticRef = topups.doc(topupId);
  const reviewRef = topups.doc("demo-manual-review-" + fixtureId);
  const purpose = "superadmin_slip_manual";
  const deviceRef = db.collection("lkShopDevices").doc("demo-notify-" + fixtureId);
  const settings = db.collection("platformSettings").doc("telegram_" + purpose);
  const previousSettings = await settings.get();
  const outboxRefs = [];
  const noticeRefs = [];
  const now = new Date();
  const demoFcmToken = "demo-only-token-" + fixtureId;
  let attemptedHttp = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    attemptedHttp++;
    throw new Error("Network sends are disabled in this smoke test");
  };
  t.after(async () => {
    globalThis.fetch = originalFetch;
    try {
      await Promise.all([
        ...outboxRefs.map(ref => ref.delete()),
        ...noticeRefs.map(ref => ref.delete()),
        deviceRef.delete(),
        reviewRef.delete(),
        ...(!fixture ? [syntheticRef.delete()] : []),
        previousSettings.exists ? settings.set(previousSettings.data()) : settings.delete(),
      ]);
    } finally {
      await deleteApp(app);
    }
  });

  if (!fixture) {
    await syntheticRef.create({
      status: "approved", amount: 100, currency: "THB", createdAt: now, reviewedAt: now,
      walletTransactionId: "demo-ledger-" + fixtureId, paymentChannel: "bank_transfer",
      verificationProvider: "synthetic_demo", verificationStatus: "matched",
      reviewedBy: "system:synthetic-demo", syntheticDemo: true,
    });
  }
  const synthetic = (await syntheticRef.get()).data();
  assert.equal(synthetic?.syntheticDemo, true);
  assert.equal(synthetic.verificationProvider, "synthetic_demo");
  assert.equal(walletNoticeKind(synthetic, bangkokDateKey(now), bangkokDateKey), "approvedToday");
  if (fixture) {
    const ledger = await tenant.collection("lalamoveWalletTransactions").doc(synthetic.walletTransactionId).get();
    assert.equal(ledger.get("reference"), `TOPUP:${topupId}`);
    assert.equal(ledger.get("syntheticDemo"), true);
  }
  const demoEvent = telegram.classifyChange("wallet_topup", { tenantId, receiptId: topupId }, null, synthetic);
  assert.equal(demoEvent.outcome, "pending_unverified");
  assert.doesNotMatch(demoEvent.text, /Slip2Go/);

  // Exercise the existing manual-review notification path using a separate demo record.
  await reviewRef.create({ status: "pending", amount: 100, submittedAt: now });
  const pending = (await reviewRef.get()).data();
  await reviewRef.update({
    status: "approved", reviewedBy: "demo-super-admin", reviewedAt: now,
    walletTransactionId: "demo-manual-ledger-" + fixtureId,
  });
  const approved = (await reviewRef.get()).data();
  assert.equal(walletNoticeKind(pending, bangkokDateKey(now), bangkokDateKey), "pending");
  assert.equal(walletNoticeKind(approved, bangkokDateKey(now), bangkokDateKey), "approvedToday");
  const reviewEvent = telegram.classifyChange("wallet_topup", {
    tenantId, receiptId: reviewRef.id,
  }, pending, approved);
  assert.equal(reviewEvent.outcome, "admin_approved");
  assert.equal(reviewEvent.amountSatang, 10000);

  // This placeholder satisfies the queue gate and cannot be used for a Telegram request.
  await settings.set({ enabled: false });
  assert.deepEqual(await telegram.enqueue(demoEvent), { queued: false, reason: "CHANNEL_DISABLED" });
  await settings.set({ enabled: true, chatId: "-1000000000000", tokenEncrypted: "v1:demo-queue-only" });
  await deviceRef.create({
    enabled: true, scope: "platform", tenantId: "global", purpose,
    roomKey: roomKey("platform", "global", purpose), fcmToken: demoFcmToken,
  });
  for (const [event, sequence, body] of [
    [demoEvent, 1, /ยังไม่ยืนยันการชำระเงิน/],
    [reviewEvent, 2, /อนุมัติคำขอแล้ว/],
  ]) {
    assert.deepEqual(await telegram.enqueue(event), { queued: true, eventId: event.id });
    assert.deepEqual(await telegram.enqueue(event), { queued: false, reason: "DUPLICATE" });
    const outboxRef = db.collection(telegram.OUTBOX).doc(event.id);
    outboxRefs.push(outboxRef);
    assert.equal((await outboxRef.get()).get("status"), "pending");
    assert.equal((await outboxRef.get()).get("outcome"), event.outcome);
    assert.deepEqual(await notify.enqueuePlatform(db, event, { pilot: true }), { queued: 1 });
    assert.deepEqual(await notify.enqueuePlatform(db, event, { pilot: true }), { queued: 0 });
    const [notice] = (await deviceRef.collection("notices").where("sequence", "==", sequence).get()).docs;
    assert.ok(notice);
    noticeRefs.push(notice.ref);
    assert.equal(notice.get("eventKind"), "financial_review");
    assert.match(notice.get("body"), body);
    assert.doesNotMatch(notice.get("body"), /Slip2Go|100|demo-notification/);
  }
  assert.equal((await deviceRef.collection("notices").get()).size, 2);
  await settings.set({ enabled: false });
  await telegram.deliver(demoEvent.id);
  await telegram.deliver(demoEvent.id);
  assert.equal((await outboxRefs[0].get()).get("status"), "unconfirmed");
  assert.equal(attemptedHttp, 0);

  const fakePushes = [];
  const messaging = { send: async message => fakePushes.push(message) };
  assert.deepEqual(await notify.sendPush(db, deviceRef.id, noticeRefs[0].id, {
    pilot: true, push: false, messaging,
  }), { sent: false, reason: "PUSH_NOT_ENABLED" });
  assert.deepEqual(await notify.sendPush(db, deviceRef.id, noticeRefs[0].id, {
    pilot: true, push: true, messaging,
  }), { sent: true });
  assert.deepEqual(await notify.sendPush(db, deviceRef.id, noticeRefs[0].id, {
    pilot: true, push: true, messaging,
  }), { sent: false, reason: "PUSH_ALREADY_ATTEMPTED" });
  assert.equal(fakePushes.length, 1);
  assert.deepEqual(fakePushes[0].data, { eventId: "1" });
  assert.equal(fakePushes[0].token, demoFcmToken);
  assert.equal((await noticeRefs[0].get()).get("pushDispatchStatus"), "sent");
});
