import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = p => readFileSync(p, "utf8");

test("PromptPay QR payload generator formats standard EMVCo payload", async () => {
  const topup = await import("../../functions/platform-promptpay-wallet-topup.js");
  const payloadPhone = topup.generatePromptPayPayload("0812345678", "100.00");
  assert.match(payloadPhone, /^00020101021229370016A00000067701011101130066812345678/);
  assert.match(payloadPhone, /5406100\.00/);
  assert.match(payloadPhone, /5802TH/);
  assert.equal(payloadPhone.length, 84);

  const payloadCitizen = topup.generatePromptPayPayload("1234567890123", "250.50");
  assert.match(payloadCitizen, /^00020101021229370016A00000067701011102131234567890123/);
  assert.match(payloadCitizen, /5406250\.50/);
  assert.match(payloadCitizen, /5802TH/);
});

test("backend exports platformPromptPayWalletTopup, payment collection, and matches incoming notifications", () => {
  const index = read("functions/index.js");
  assert.match(index, /exports\.platformPromptPayWalletTopup\s*=/);
  assert.match(index, /exports\.getPlatformPaymentCollection\s*=/);
  assert.match(index, /exports\.updatePlatformPaymentCollection\s*=/);

  const deploy = read("tools/deploy-platform-connect-pairing.sh");
  assert.match(deploy, /functions:platformPromptPayWalletTopup/);
  assert.match(deploy, /functions:getPlatformPaymentCollection/);
  assert.match(deploy, /functions:updatePlatformPaymentCollection/);

  const pairing = read("functions/platform-connect-pairing.js");
  assert.match(pairing, /platformPromptPayWalletAmountHoldsV1/);
  assert.match(pairing, /lalamoveWalletTransactions/);
  assert.match(pairing, /status:\s*"approved"/);
  assert.match(pairing, /matched_topup/);
});

test("AdminPage mounts PlatformLineWalletTopup in delivery wallet workspace", () => {
  const adminPage = read("react-app/src/pages/AdminPage.jsx");
  assert.match(adminPage, /import\s*\{\s*PlatformLineWalletTopup\s*\}\s*from/);
  assert.match(adminPage, /<PlatformLineWalletTopup/);
  assert.doesNotMatch(adminPage, /id="lalamoveFodWalletTopupPanel"/);
});
