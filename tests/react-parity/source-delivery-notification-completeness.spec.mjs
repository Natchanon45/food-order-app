import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const events=require("../../functions/tenant-telegram-events")._privateForTests;
const pg=require("../../functions/lk-shop-notifications")._privateForTests;
const raw=require("../../functions/pg-connect-raw-notice");
const tenantId="tenant-1234",id="order-1234",now=Date.parse("2026-12-01T03:19:00Z");
const base={tenantId,billNo:"B261201-00004",orderType:"delivery",deliveryProvider:"lalamove",paymentMethod:"promptpay",paymentStatus:"pending_verification",status:"pending",totalAmount:407,paymentQrMode:"confirmed_order_5m",paymentQrSlipFallbackStatus:"not_required",items:[{},{}]};
const classify=(before,after)=>events.orderEvents(tenantId,id,before,after);
test("no staff order notification before bank match or original slip",()=>assert.deepEqual(classify(null,base),[]));
test("raw selected bank text is independent, filtered, exact, chunked and only for Admin/Cashier",()=>{
 const input={kind:"raw_notification",eventId:"a".repeat(64),source:"line_scb_connect",appPackage:"jp.naver.line.android",notificationTitle:"SCB Connect",notificationText:"รายการเงินเข้า 407.00 บาท เข้าบัญชี X-1677",deviceObservedAt:new Date(now).toISOString()};
 const n=raw.parse(input,now),hash=raw.idFor(tenantId,"device-1",n);
 const [e]=raw.entries(tenantId,hash,n,"ร้านทดสอบ");
 assert.deepEqual(e.purposes,["admin_store","cashier_delivery"]);
 assert.match(events.textFor(e,"cashier_delivery"),/ข้อความ Notification ตามที่ Android ส่ง:\nรายการเงินเข้า 407.00 บาท เข้าบัญชี X-1677/);
 assert.equal(events.textFor(e,"kitchen_delivery"),"");
 assert.ok(pg.kindLabels[e.kind]);
 assert.equal(raw.idFor(tenantId,"device-1",n),raw.idFor(tenantId,"device-1",raw.parse({...input,eventId:"b".repeat(64)},now)));
 for(const patch of [{notificationText:"รายการเงินเข้า OTP 123456"},{notificationText:"เงินเข้า แต่โอนออก 407 บาท"},{notificationTitle:"private chat"},{appPackage:"com.fake.app"},{source:"bank_other_installed"},{deviceObservedAt:"2020-01-01T00:00:00Z"}])assert.throws(()=>raw.parse({...input,...patch},now));
 const long="ทดสอบข้อความ".repeat(120);const parts=raw.chunks(long,500);assert.equal(parts.join(""),long);assert.ok(parts.every(x=>Buffer.byteLength(x)<=500));
});
test("same commit may produce both original-slip and OCR notices, never kitchen",()=>{
 const after={...base,paymentQrSlipFallbackStatus:"submitted",paymentReviewRequired:true,paymentSlipPath:"tenants/"+tenantId+"/payment-slips/"+id+"/slip.jpg",companionAutoOCRReview:{status:"matched_unverified",recipientSuffix:"X-1677",timeDifferenceSeconds:15}};
 const out=classify(base,after);
 assert.deepEqual(out.map(e=>e.kind),["original_slip","ocr_matched"]);
 for(const e of out){assert.deepEqual(e.purposes,["admin_store","cashier_delivery"]);assert.ok(pg.kindLabels[e.kind]);}
 assert.match(events.textFor(out[0],"cashier_delivery"),/แนบสลิปแล้ว รอแคชเชียร์ตรวจสอบ/);
 assert.match(events.textFor(out[1],"cashier_delivery"),/Google Vision OCR จับคู่หลักฐานอัตโนมัติ/);
 assert.deepEqual(classify(after,after),[]);
});
test("manual approval targets Admin and Kitchen; rejection Admin only; Stripe roles and messages differ",()=>{
 const after={...base,paymentStatus:"paid",cashierManualBankReceiptAttested:true,bankManualReview:{status:"approve",reviewedBy:"cashier-1"}};
 const [approved]=classify(base,after);
 assert.deepEqual(approved.purposes,["admin_store","kitchen_delivery"]);
 assert.match(events.textFor(approved,"kitchen_delivery"),/ผู้ตรวจสอบ: cashier-1/);
 const [rejected]=classify(base,{...base,status:"cancelled",cancellationSource:"cashier",slipCheckStatus:"cashier_rejected",financialReviewRequired:true});
 assert.deepEqual(rejected.purposes,["admin_store"]);assert.ok(pg.kindLabels[rejected.kind]);
 const [stripe]=classify(base,{...base,paymentMethod:"stripe_connect",paymentStatus:"paid"});
 assert.deepEqual(stripe.purposes,["cashier_delivery","kitchen_delivery"]);
 assert.match(events.textFor(stripe,"cashier_delivery"),/ยอดรวม: 407.00 บาท/);
 assert.match(events.textFor(stripe,"kitchen_delivery"),/กรุณาตรวจรายการอาหาร/);
});
test("COD intake and completed courier notice preserve unverified financial meaning",()=>{
 const cod={...base,paymentMethod:"cod",paymentStatus:"unpaid"};
 const [created]=classify(null,cod);assert.equal(created.kind,"cod_created");
 assert.equal(created.purposes.length,3);
 const [delivered]=classify(cod,{...cod,lalamoveOrderStatus:"COMPLETED",status:"completed"});
 assert.equal(delivered.kind,"cod_delivered");assert.deepEqual(delivered.purposes,["admin_store"]);
 assert.match(events.textFor(delivered,"admin_store"),/ยังไม่มีหลักฐานเงินส่งคืนร้าน/);
});

test("COD messages preserve order delivery provider and source role-specific text in both channels",()=>{
 const cod={...base,paymentMethod:"cod",paymentStatus:"unpaid",deliveryProvider:"self",totalAmount:355,billNo:"B261201-00012"};
 const [e]=classify(null,cod);
 assert.equal(e.deliveryProvider,"self");
 const cashier=["🛵 ออร์เดอร์ Delivery ใหม่ • แคชเชียร์","เลขที่บิล: B261201-00012","จำนวนอาหาร: 2 รายการ","ยอดรวม: 355.00 บาท","ชำระเงินปลายทาง (COD)"].join("\n");
 const kitchen=["🍳 ออร์เดอร์ Delivery ใหม่ • ครัว","เลขที่บิล: B261201-00012","จำนวนอาหาร: 2 รายการ","กรุณาตรวจรายการอาหาร"].join("\n");
 const admin=cashier.replace("แคชเชียร์","แอดมิน");
 for(const [purpose,body] of [["cashier_delivery",cashier],["kitchen_delivery",kitchen],["admin_store",admin]]){
  assert.equal(events.textFor(e,purpose,{includeLink:false}),body);
  assert.equal(events.textFor(e,purpose),body+"\nhttps://penguin-food.web.app/"+(purpose==="admin_store"?"admin":purpose==="cashier_delivery"?"cashier?orderId="+id:"kitchen?orderId="+id));
  assert.doesNotMatch(body,/Lalamove/);
  const [lalamove]=classify(null,{...cod,deliveryProvider:"lalamove"});
  assert.equal(events.textFor(lalamove,purpose,{includeLink:false}),["ออร์เดอร์ Delivery ใหม่ • COD ผ่าน Lalamove","เลขที่บิล: B261201-00012","ยอดร้าน: 355.00 บาท","ร้านต้องประสานการเก็บเงินกับ Lalamove เองก่อนจัดส่ง ยังไม่ยืนยันการชำระ"].join("\n"));
  const [unknown]=classify(null,{...cod,deliveryProvider:undefined});
  assert.doesNotMatch(events.textFor(unknown,purpose),/Lalamove/);
 }
 assert.deepEqual(classify(cod,cod),[]);
});
