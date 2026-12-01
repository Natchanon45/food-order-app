import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const p=require("../../functions/pg-connect-cashier-reconcile").__test;
const events=require("../../functions/tenant-telegram-events")._privateForTests;
const receiver=require("../../functions/platform-connect-receiver-policy");
const qr=require("../../functions/payment-companion-qr-policy");
const tenantId="tenant-test-123",orderId="order-test-123",observed=Date.parse("2026-12-01T03:19:00Z");
const store={data:()=>({shopName:"Test shop",bankName:"SCB",bankAccountNumber:"1234561677",bankAccountName:"Test",promptPayId:"0812345678",promptPayName:"Test"}),updateTime:{seconds:1,nanoseconds:2}};
const r=receiver.receiver(store,"tenant"),link={confirmed:true,revision:r.revision,confirmedMs:observed-60000};
const notice={id:"a".repeat(64),eventId:"b".repeat(64),tenantId,scope:"tenant",kitchenAdmitted:true,receiverRevision:r.revision,source:"line_scb_connect",receiverSuffix:"X-1677",amountSatang:40700,timeBasis:"device_observed_only",observedMs:observed,receivedMs:observed+1000};
const release={status:"admitted_unverified",purpose:"uat_merchant_risk_kitchen_only",notificationId:notice.id,bankCode:"scb",accountLast4:"1677",receiverRevision:r.revision,source:notice.source,amountSatang:40700,timeBasis:notice.timeBasis,matchMode:"qr_partial_observed",timeDifferenceSeconds:29,noticeReceivedAtUTC:new Date(notice.receivedMs).toISOString(),deviceObservedAtUTC:new Date(observed).toISOString(),bankConfirmed:false,paymentVerified:false,canDispatchRider:false};
const order={tenantId,billNo:"B261201-00004",orderType:"delivery",deliveryProvider:"lalamove",paymentMethod:"promptpay",paymentStatus:"pending_verification",status:"pending",totalAmount:407,paymentQrMode:"confirmed_order_5m",paymentQrSlipFallbackStatus:"not_required",paymentQrReceiverRevision:qr.storeQrRevision(store),promptPayQRRecipientId:"0812345678",kitchenAdmissionSource:"bank_notification_merchant_risk",companionKitchenRelease:release};
const claim={tenantId,orderId,noticeId:notice.id};
test("cashier may attest only a server-admitted order with original claim and unchanged receiving account/amount",()=>{
 assert.equal(p.checkEvidence(order,notice,claim,store,link,tenantId,orderId),true);
 assert.equal(p.checkEvidence({...order,deliveryProvider:"self"},notice,claim,store,link,tenantId,orderId),true);
 for(const o of [{...order,totalAmount:408},{...order,status:"cancelled"},{...order,paymentSlipPath:"other.png"},{...order,paymentStatus:"paid"},{...order,lalamoveOrderId:"already-dispatched"}])
 assert.equal(p.checkEvidence(o,notice,claim,store,link,tenantId,orderId),false);
 assert.equal(p.checkEvidence(order,notice,{...claim,orderId:"other"},store,link,tenantId,orderId),false);
 assert.equal(p.checkEvidence(order,{...notice,receiverSuffix:"X-1234"},claim,store,link,tenantId,orderId),false);
 assert.equal(p.checkEvidence(order,notice,claim,store,{...link,revision:"changed"},tenantId,orderId),false);
});
test("same Source admission body for PG Notify and Telegram; role-scoped link, masked account and no bank timestamp claim",()=>{
 const before={...order};delete before.companionKitchenRelease;
 const e={...events.orderEvent(tenantId,orderId,before,order),storeName:"Test shop"};
 const body=events.textFor(e,"cashier_delivery",{includeLink:false});
 assert.equal(body,["🍳 ปล่อยออเดอร์เข้าครัวจากรายการแจ้งเงินเข้า","ร้าน: Test shop","เลขที่บิล: B261201-00004","ยอดจับคู่: 407.00 บาท","บัญชีรับเงินที่ผูก: scb ••••1677","LINE ส่งข้อความตัด • Android รับหลังสร้างออเดอร์ 29 วินาที (ไม่มีเวลาโอนธนาคาร)","รูปแบบตรวจสอบ: qr_partial_observed","⚠️ Android/LINE ไม่ใช่ธนาคารยืนยันเงิน โปรดตรวจรับเงินจริง","⚠️ ห้ามเรียก Lalamove จนกว่าจะยืนยันเงิน"].join("\n"));
 assert.equal(events.textFor(e,"cashier_delivery"),body+"\nhttps://penguin-food.web.app/cashier?orderId="+orderId);
 assert.equal(events.textFor(e,"kitchen_delivery"),body+"\nhttps://penguin-food.web.app/kitchen?orderId="+orderId);
 assert.equal(events.orderEvent(tenantId,orderId,order,order),null);
 const confirmed={...order,paymentStatus:"paid",cashierManualBankReceiptAttested:true};
 const paid=events.orderEvent(tenantId,orderId,order,confirmed);
 assert.deepEqual(paid.purposes,["admin_store"]);
 assert.match(events.textFor(paid,"admin_store"),/ครัวได้รับออร์เดอร์ก่อนหน้านี้ ไม่ส่งเข้าครัวซ้ำ/);
 assert.equal(events.textFor(paid,"kitchen_delivery"),"");
});
test("cashier JSX uses Source review section, no generic BankAlert review for admitted order",()=>{
 const s=readFileSync("react-app/src/pages/CashierPage.jsx","utf8");
 assert.match(s,/cashier-bank-alert-reconciliation/);
 assert.match(s,/ยอด Android\/LINE ตรงเงื่อนไข/);
 assert.match(s,/data-bank-cashier-reconcile/);
 assert.doesNotMatch(s,/<CompanionCashierReview/);
 assert.doesNotMatch(s,/ส่งเข้าครัวจากรายการแจ้งเงินเข้าแล้ว \(ยังไม่ยืนยันชำระ\)/);
});
