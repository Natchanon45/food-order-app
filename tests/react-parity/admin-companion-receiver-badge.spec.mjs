import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {companionReceiverBadge as badge} from "../../react-app/src/utils/companionReceiverBadge.mjs";
test("receiver badge uses confirmed readback, not number of devices or legacy dashboard",()=>{
 assert.deepEqual(badge({confirmed:true}),{label:"ยืนยันบัญชีแล้ว",tone:"ready"});
 assert.deepEqual(badge({confirmed:false}),{label:"ยังไม่ยืนยันบัญชี",tone:"neutral"});
 assert.deepEqual(badge({confirmed:false,requiresReconfirmation:true}),{label:"รอยืนยันใหม่",tone:"warning"});
 assert.equal(badge({confirmed:true},"error").tone,"neutral");
 assert.equal(badge(null,"loading").label,"กำลังตรวจสอบ");
 assert.equal(badge(null,"error").label,"ยังไม่ยืนยันข้อมูล");
});
test("merchant readback is propagated to outer settings badge, including read failure",()=>{
 const outer=readFileSync("react-app/src/components/PaymentCompanionPairingCard.jsx","utf8");
 const inner=readFileSync("react-app/src/components/PlatformCompanionPairing.jsx","utf8");
 assert.match(outer,/onReceiverStateChange=\{setPairingReceiverState\}/);
 assert.match(outer,/status=\{receiverBadge.label\} statusTone=\{receiverBadge.tone\}/);
 assert.match(inner,/onReceiverStateChange\?\.\(\{receiver:data.receiver\|\|null,readState:"ready"\}\)/);
 assert.match(inner,/onReceiverStateChange\?\.\(\{receiver:null,readState:"error"\}\)/);
 assert.match(inner,/\{receiverBadge.label\}/);
});
