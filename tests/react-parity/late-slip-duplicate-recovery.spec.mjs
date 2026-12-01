import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {classifyLateSlipFailure} from "../../react-app/src/utils/lateSlipFailure.mjs";
test("duplicate and definitive invalid evidence permit replacement",()=>{
 assert.equal(classifyLateSlipFailure({code:"functions/already-exists",message:"BANK_SLIP_DUPLICATE"}),"duplicate");
 assert.equal(classifyLateSlipFailure({code:"functions/failed-precondition",message:"COMPANION_SLIP_NOT_CONFIRMED"}),"invalid");
 assert.equal(classifyLateSlipFailure({code:"functions/invalid-argument",message:"COMPANION_LATE_SLIP_INVALID"}),"invalid");
});
test("ambiguous errors and already submitted never permit replacement",()=>{
 for(const e of [{code:"functions/unavailable"},{code:"functions/internal"},{code:"functions/permission-denied"},{code:"functions/failed-precondition",message:"COMPANION_SLIP_ALREADY_SUBMITTED"},{code:"functions/failed-precondition",message:"COMPANION_SLIP_REVIEW_NOT_ELIGIBLE"}])
 assert.equal(classifyLateSlipFailure(e),"unconfirmed");
});
test("duplicate hash is rejected before any writes, with idempotency retained",()=>{
 const s=readFileSync("functions/payment-companion-qr.js","utf8");
 assert.ok(s.indexOf('if(prior.exists)throw err("already-exists","BANK_SLIP_DUPLICATE")')<s.indexOf("tx.create(claim"));
 assert.match(s,/alreadySubmitted:true/);
 assert.match(s,/paymentVerified:false,kitchenReleased:false/);
 const ui=readFileSync("react-app/src/components/CompanionConfirmedQr.jsx","utf8");
 assert.match(ui,/stagedPath.current="";setAttempted\(false\);setFile\(null\)/);
 const dict=JSON.parse(readFileSync("react-app/src/i18n/parity-translations.json"));
 assert.match(dict.th.delivery.checkout.payment.slip_duplicate,/สลิปนี้เคยใช้กับคำสั่งซื้ออื่นแล้ว/);
});
