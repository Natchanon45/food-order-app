import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const retired=require("./retired-slip-payment");
const {inspectSlip}=require("./slip-verification");
const names=["verifyDeliveryPaymentSlip","submitTenantRevenueSharePayment","submitTenantLalamoveWalletTopup","getPlatformSlipVerification","updatePlatformSlipVerification","testPlatformSlipVerification"];
test("retired provider endpoints reject new actions, shared verifier never matches or permits fallback",async()=>{
 const fetch=globalThis.fetch;
 globalThis.fetch=()=>{throw Error("Unexpected provider network request");};
 try{
  for(const name of names){assert.equal(typeof retired[name],"function");await assert.rejects(async()=>retired[name].run({data:{}}),e=>e.code==="failed-precondition"&&e.message==="LEGACY_SLIP_PAYMENT_RETIRED");}
  const r=await inspectSlip(Buffer.from("fixture"),"image/png","fixture.png",590,{providerOverride:"slip2go"});
  assert.equal(r.provider,"retired");assert.equal(r.amountMatched,false);assert.equal(r.fallbackAllowed,false);
 }finally{globalThis.fetch=fetch;}
});
test("active checkout does not call the retired verifier; historical review and original QR slip remain",()=>{
 const read=p=>readFileSync(p,"utf8");
 const delivery=read("react-app/src/pages/DeliveryPage.jsx"),report=read("react-app/src/pages/RevenueShareReportPage.jsx");
 assert.doesNotMatch(delivery,/verifyDeliveryPaymentSlip/);
 assert.match(delivery,/if \(paymentMethod==="promptpay" && !confirmedQrFlow\)/);
 assert.match(delivery,/startStripeDeliveryCheckout/);
 assert.match(report,/data-platform-payment-rails/);
 assert.doesNotMatch(report,/id="submitRevenueShareSlip"/);
 assert.match(read("functions/public-delivery-submit.js"),/order.paymentQrMode !== "confirmed_order_5m"\)\s*throw new HttpsError\("failed-precondition", "LEGACY_SLIP_PAYMENT_RETIRED"\)/);
 assert.match(read("functions/payment-companion-qr.js"),/exports.submitPublicCompanionLateSlip/);
 assert.match(read("functions/revenue-share.js"),/exports.reviewRevenueSharePayment/);
 assert.match(read("functions/tenant-lalamove-wallet.js"),/exports.reviewTenantLalamoveWalletTopup/);
 for(const file of ["slip-verification","delivery-slip","platform-settings","revenue-share","tenant-lalamove-wallet"])assert.doesNotMatch(read("functions/"+file+".js"),/api\/verify-slip\/qr-image\/info|connect\.slip2go\.com|api\/account\/info/);
});
