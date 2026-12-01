"use strict";
// Tenant Telegram is presentation only. Source of truth: Firestore order and
// proof documents. No notification can mark Paid, debit wallet or admit kitchen.
const {onDocumentWritten,onDocumentCreated}=require("firebase-functions/v2/firestore");
const {defineSecret}=require("firebase-functions/params");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {createHash}=require("node:crypto");
const { _privateForTests: secrets }=require("./platform-telegram");
const { _privateForTests: channels }=require("./tenant-telegram");
const REGION="asia-southeast1";
const telegramKey=defineSecret("PENGUIN_TELEGRAM_ENCRYPTION_KEY");
const ID=/^[A-Za-z0-9_-]{4,128}$/;
const MAX_AMOUNT_SATANG=100000000;
const ALLOWED=new Set(channels.PURPOSES);
const SITE="https://penguin-food.web.app";
const kinds={
 pos_paid:"ออร์เดอร์หน้าร้าน · ชำระเงินสำเร็จ",
 raw_bank_notice:"ข้อความเงินเข้าตามต้นฉบับ",
 bank_intake:"ออร์เดอร์ Delivery ใหม่",
 ocr_matched:"Google Vision OCR จับคู่หลักฐานอัตโนมัติ",
 cod_delivered:"แจ้งเตือนตรวจสอบ COD",
 cod_created:"ออร์เดอร์ Delivery COD ใหม่ • ยังไม่ยืนยันการรับเงิน ต้องประสานการเก็บเงินกับคนขับเอง",
 pending_slip:"Delivery แนบหลักฐานแล้ว • รอตรวจรับเงินจริง ห้ามถือว่าชำระสำเร็จ",
 original_slip:"Delivery รับสลิปต้นฉบับหลัง QR • รอตรวจรับเงินจริง",
 uat_kitchen:"BankAlert UAT • ส่งเข้าครัวเบื้องต้นแล้ว แต่ยังไม่ยืนยันเงินเข้า และยังห้ามเรียก Lalamove",
 paid:"Delivery ระบบบันทึกสถานะชำระแล้ว • ตรวจสอบรายการในระบบ",
 cashier_rejected:"Delivery แคชเชียร์ไม่อนุมัติ • ยกเลิกออเดอร์ ไม่ส่งเข้าครัว ยังไม่ยืนยันคืนเงิน",
 wallet_topup:"เติมเครดิต Lalamove",
 revenue_share:"ส่วนแบ่ง Delivery",
 hybrid_platform_fee:"ค่าสมาชิกและค่าบริการแพลตฟอร์ม",
};
function satang(value){
 if(typeof value!=="number"||!Number.isFinite(value))return null;
 const amount=Math.round(value*100);
 return Number.isSafeInteger(amount)&&amount>0&&amount<=MAX_AMOUNT_SATANG&&
   Math.abs(value*100-amount)<0.00001?amount:null;
}
function orderEvent(tenantId,orderId,before,after,onlyKind=null){
 if(!ID.test(tenantId||"")||!ID.test(orderId||"")||!after||
   after.tenantId!==tenantId||after.orderType!=="delivery"||!["cod","promptpay","stripe_connect"].includes(after.paymentMethod))return null;
 const fresh=!before;
 const paid=after.paymentStatus==="paid"&&before?.paymentStatus!=="paid";
 const uat=after.companionKitchenRelease?.status==="admitted_unverified"&&
   before?.companionKitchenRelease?.status!=="admitted_unverified"&&
   after.paymentStatus==="pending_verification"&&after.companionKitchenRelease.paymentVerified===false&&
   after.companionKitchenRelease.canDispatchRider===false;
 const originalSlip=after.paymentQrMode==="confirmed_order_5m"&&
   after.paymentQrSlipFallbackStatus==="submitted"&&before?.paymentQrSlipFallbackStatus!=="submitted"&&
   after.paymentStatus==="pending_verification"&&after.paymentReviewRequired===true&&
   typeof after.paymentSlipPath==="string"&&after.paymentSlipPath.startsWith("tenants/"+tenantId+"/payment-slips/"+orderId+"/");
 const manual=after.paymentMethod==="promptpay"&&
   after.paymentQrMode!=="confirmed_order_5m"&&
   after.paymentReviewRequired===true&&after.paymentStatus==="pending_verification"&&
   Boolean(after.paymentSlipPath)&&
   (fresh||before?.paymentReviewRequired!==true);
 const cod=fresh&&after.paymentMethod==="cod"&&after.paymentStatus==="unpaid";
 const bankIntake=fresh&&after.paymentMethod==="promptpay"&&after.deliveryProvider==="lalamove"&&after.paymentQrMode!=="confirmed_order_5m"&&after.paymentStatus==="pending_verification";
 const rejected=after.status==="cancelled"&&before?.status!=="cancelled"&&after.cancellationSource==="cashier"&&after.slipCheckStatus==="cashier_rejected"&&after.financialReviewRequired===true;
 const ocr=after.companionAutoOCRReview?.status==="matched_unverified"&&before?.companionAutoOCRReview?.status!=="matched_unverified"&&after.paymentStatus==="pending_verification";
 const codDelivered=after.paymentMethod==="cod"&&after.paymentStatus!=="paid"&&after.lalamoveOrderStatus==="COMPLETED"&&before?.lalamoveOrderStatus!=="COMPLETED";
 const candidates=[paid&&"paid",rejected&&"cashier_rejected",uat&&"uat_kitchen",originalSlip&&"original_slip",manual&&!bankIntake&&"pending_slip",bankIntake&&"bank_intake",cod&&"cod_created",ocr&&"ocr_matched",codDelivered&&"cod_delivered"].filter(Boolean);
 const kind=onlyKind?(candidates.includes(onlyKind)?onlyKind:null):candidates[0];
 if(!kind)return null;
 const amountSatang=satang(after.totalAmount);
 if(!amountSatang)return null;
 const reconciled=kind==="paid"&&before?.companionKitchenRelease?.status==="admitted_unverified"&&after.cashierManualBankReceiptAttested===true;
 const approved=kind==="paid"&&after.bankManualReview?.status==="approve"&&after.cashierManualBankReceiptAttested===true;
 const purposes=reconciled||kind==="cod_delivered"?["admin_store"]:approved?["admin_store","kitchen_delivery"]:kind==="paid"&&after.paymentMethod==="stripe_connect"?["cashier_delivery","kitchen_delivery"]:kind==="original_slip"||kind==="pending_slip"||kind==="bank_intake"||kind==="ocr_matched"
   ?["admin_store","cashier_delivery"]:kind==="cashier_rejected"?["admin_store"]:channels.PURPOSES;
 const bill=typeof after.billNo==="string"&&/^B[0-9]{6}-(?:[0-9]{5,10}|L[0-9A-F]{12})$/.test(after.billNo)?after.billNo:orderId;
 return {kind,tenantId,orderId,amountSatang,bill,purposes,reconciled,approved,method:after.paymentMethod,deliveryProvider:after.deliveryProvider,itemCount:Array.isArray(after.items)?after.items.length:0,review:after.bankManualReview||{},...(ocr?{ocr:after.companionAutoOCRReview}:{}),...(uat?{release:after.companionKitchenRelease}:{} )};
}
function posPaidEvent(tenantId,orderId,before,after){
 if(!ID.test(tenantId||"")||!ID.test(orderId||"")||after?.tenantId!==tenantId||
  after.orderType!=="walkin"||after.orderSource!=="cashier_walkin"||after.paymentMethod!=="promptpay"||
  after.paymentStatus!=="paid"||before?.paymentStatus==="paid"||after.status==="cancelled"||
  after.cashierManualBankReceiptAttested!==true||after.bankManualReview?.status!=="reconciled"||
  after.bankManualReview?.source!=="cashier_confirmed_bank_receipt")return null;
 const amountSatang=satang(after.totalAmount);if(!amountSatang)return null;
 return {kind:"pos_paid",tenantId,orderId,amountSatang,bill:typeof after.billNo==="string"&&/^B[0-9]{6}-[0-9]{5,10}$/.test(after.billNo)?after.billNo:orderId,
  purposes:channels.PURPOSES,method:"promptpay",itemCount:Array.isArray(after.items)?after.items.length:0};
}
function orderEvents(tenantId,orderId,before,after){
 const pos=posPaidEvent(tenantId,orderId,before,after);
 if(pos)return [pos];
 return ["paid","cashier_rejected","uat_kitchen","original_slip","pending_slip","bank_intake","cod_created","ocr_matched","cod_delivered"].map(k=>orderEvent(tenantId,orderId,before,after,k)).filter(Boolean);
}
function financeEvent(tenantId,receiptId,kind,before,after){
 if(!ID.test(tenantId||"")||!ID.test(receiptId||"")||!after||
   !["wallet_topup","revenue_share","hybrid_platform_fee"].includes(kind))return null;
 if(kind==="hybrid_platform_fee"&&
    (after.tenantId!==tenantId||!ID.test(after.invoiceId||"")))return null;
 // Every intake and every later decision is an idempotent distinct event.
 const hybrid=kind==="hybrid_platform_fee",next=String(after.status||"");
 if(!(hybrid?["pending_review","paid","rejected"]:["pending","approved","rejected"]).includes(next)||
    before?.status===next||before&&(hybrid?before.status!=="pending_review":before.status!=="pending"))return null;
 const value=kind==="wallet_topup"||hybrid?after.amount:after.platformAmountDue;
 const amountSatang=satang(value);
 if(!amountSatang)return null;
 const result=next==="paid"?"ระบบบันทึกชำระค่าบริการแล้ว":
  next==="approved"?"ระบบบันทึกการอนุมัติแล้ว":
  next==="rejected"?"ระบบปฏิเสธรายการแล้ว":
  hybrid?"รับสลิปค่าบริการแล้ว รอ Superadmin ตรวจสอบ ยังไม่ถือว่าชำระสำเร็จ":
  "รับหลักฐานแล้ว โปรดตรวจเงื่อนไขในระบบ ยังไม่ใช่การอนุมัติ";
 return {kind,tenantId,orderId:receiptId,amountSatang,bill:receiptId,purposes:["admin_store"],result,phase:next};
}
// Port of LUKKAJA payment_companion_kitchen_admission.go and
// restaurant_cashier_bank_transfer_reconcile.go. Both channels share the body.
function admissionBody(entry){
 const r=entry.release||{},seconds=Math.abs(Number(r.timeDifferenceSeconds)||0);
 const amount=(entry.amountSatang/100).toFixed(2);
 const store=entry.storeName||entry.tenantId;
 if(entry.reconciled)return ["✅ แคชเชียร์ตรวจรับเงินจริงแล้ว • พร้อมเพย์/โอนเงิน",
  "เลขที่บิล: "+entry.bill,"ร้าน: "+store,"ยอดรับเงิน: "+amount+" บาท",
  "สถานะ: ชำระแล้ว","หมายเหตุ: ครัวได้รับออร์เดอร์ก่อนหน้านี้ ไม่ส่งเข้าครัวซ้ำ"].join("\n");
 if(entry.kind!=="uat_kitchen")return "";
 const timing=r.timeBasis==="device_observed_only"
  ?"LINE ส่งข้อความตัด • Android รับหลังสร้างออเดอร์ "+seconds+" วินาที (ไม่มีเวลาโอนธนาคาร)"
  :r.timeBasis==="device_observed_same_bank_minute"
   ?"LINE ระบุเวลาเป็นนาที • อุปกรณ์รับแจ้งหลังสร้างออเดอร์ "+seconds+" วินาที (ไม่ใช่เวลาโอนที่แน่ชัด)"
   :(r.matchMode==="notification_before_order"?"โอนก่อนสั่ง: ":"โอนหลังยืนยัน: ")+seconds+" วินาที";
 return ["🍳 ปล่อยออเดอร์เข้าครัวจากรายการแจ้งเงินเข้า",
  "ร้าน: "+store,"เลขที่บิล: "+entry.bill,"ยอดจับคู่: "+amount+" บาท",
  "บัญชีรับเงินที่ผูก: "+(/^[a-z]+$/.test(r.bankCode||"")?r.bankCode:"-")+" ••••"+(/^\d{4}$/.test(r.accountLast4||"")?r.accountLast4:"-"),
  timing,"รูปแบบตรวจสอบ: "+(["qr_partial_observed","qr_after_order","notification_before_order"].includes(r.matchMode)?r.matchMode:"-"),
  "⚠️ Android/LINE ไม่ใช่ธนาคารยืนยันเงิน โปรดตรวจรับเงินจริง",
  "⚠️ ห้ามเรียก Lalamove จนกว่าจะยืนยันเงิน"].join("\n");
}
async function withStoreName(db,entry,tenant){
 const store=(await db.collection("tenants").doc(entry.tenantId).collection("settings").doc("store").get()).data()||{};
 let review=entry.review;
 if(entry.kind==="cashier_rejected"){
  const audit=(await db.collection("tenants").doc(entry.tenantId).collection("cashierLateSlipRejectionAudit").doc(entry.orderId).get()).data();
  if(audit?.tenantId===entry.tenantId&&audit.orderId===entry.orderId&&audit.status==="reject")
   review={reviewedBy:audit.reviewedByUid,reason:audit.reason};
 }
 return {...entry,review,storeName:String(store.shopName||tenant?.name||entry.tenantId).trim().slice(0,150)};
}
function sourceOrderBody(e,purpose){
 const amount=(e.amountSatang/100).toFixed(2),store=e.storeName||e.tenantId,bill=e.bill;
 if(e.kind==="pos_paid")return ["ออร์เดอร์หน้าร้าน · ชำระเงินสำเร็จ","เลขที่บิล: "+bill,"จำนวนอาหาร: "+e.itemCount+" รายการ","ยอดชำระ: "+amount+" บาท","วิธีชำระ: PromptPay / โอนเงิน","แคชเชียร์ยืนยันรับเงินจริงแล้ว"].join("\n");
 if(e.kind==="raw_bank_notice")return e.body;
 if(e.kind==="bank_intake")return ["🛵 ออร์เดอร์ Delivery ใหม่ • ตรวจสอบพร้อมเพย์/โอนเงิน","เลขที่บิล: "+bill,"จำนวนอาหาร: "+e.itemCount+" รายการ","ยอดรวม: "+amount+" บาท","หาก Android Alert จับคู่ไม่ได้ ลูกค้าต้องแนบสลิป และแคชเชียร์ต้องตรวจรับเงินจริงก่อนอนุมัติ"].join("\n");
 if(e.kind==="original_slip"||e.kind==="pending_slip")return ["⚠️ พร้อมเพย์/โอนเงินรอแคชเชียร์ตรวจสอบ","ร้าน: "+store,"เลขที่บิล: "+bill,"ยอดคำสั่งซื้อ: "+amount+" บาท","แนบสลิปแล้ว รอแคชเชียร์ตรวจสอบ","แคชเชียร์ต้องตรวจเงินจริงและอนุมัติ/ไม่อนุมัติ • ห้ามส่งเข้าครัวก่อนอนุมัติ"].join("\n");
 if(e.approved||e.kind==="cashier_rejected")return ["🧾 พร้อมเพย์/โอนเงิน • แคชเชียร์"+(e.approved?"อนุมัติ":"ไม่อนุมัติ"),"ร้าน: "+store,"เลขที่บิล: "+bill,"ยอดคำสั่งซื้อ: "+amount+" บาท","ผู้ตรวจสอบ: "+(e.review.reviewedBy||"-"),...(e.approved?["ตรวจบัญชีรับเงินจริงด้วยตนเองและแนบสลิปต้นฉบับแล้ว • ส่งเข้าครัว"]:["เหตุผล: "+(e.review.reason||"-"),"ออร์เดอร์ถูกยกเลิก • ไม่ส่งเข้าครัว"])].join("\n");
 if(e.kind==="cod_created"){
  if(e.deliveryProvider==="lalamove")return ["ออร์เดอร์ Delivery ใหม่ • COD ผ่าน Lalamove","เลขที่บิล: "+bill,"ยอดร้าน: "+amount+" บาท","ร้านต้องประสานการเก็บเงินกับ Lalamove เองก่อนจัดส่ง ยังไม่ยืนยันการชำระ"].join("\n");
  // LUKKAJA restaurant_public_react_cod.go: role-specific self-delivery notices.
  if(e.deliveryProvider==="self"&&purpose==="kitchen_delivery")return ["🍳 ออร์เดอร์ Delivery ใหม่ • ครัว","เลขที่บิล: "+bill,"จำนวนอาหาร: "+e.itemCount+" รายการ","กรุณาตรวจรายการอาหาร"].join("\n");
  const title=purpose==="admin_store"?"🛵 ออร์เดอร์ Delivery ใหม่ • แอดมิน":"🛵 ออร์เดอร์ Delivery ใหม่ • แคชเชียร์";
  return [title,"เลขที่บิล: "+bill,"จำนวนอาหาร: "+e.itemCount+" รายการ","ยอดรวม: "+amount+" บาท","ชำระเงินปลายทาง (COD)"].join("\n");
 }
 if(e.kind==="cod_delivered")return ["PENGUIN | แจ้งเตือนตรวจสอบ COD","ร้าน: "+store,"เลขที่บิล: "+bill,"สถานะ: Lalamove แจ้งจัดส่ง COD สำเร็จ — ยังไม่มีหลักฐานเงินส่งคืนร้าน","การจัดส่งสำเร็จและผลตรวจสลิปไม่ใช่หลักฐานว่าเงินเข้าร้านแล้ว","Admin ร้านค้าตรวจสอบหลักฐานเงินเข้าบัญชีของร้านก่อนดำเนินการทางการเงิน"].join("\n");
 if(e.kind==="paid"&&e.method==="stripe_connect")return purpose==="kitchen_delivery"?["🍳 ออร์เดอร์ Delivery ใหม่ • ครัว","เลขที่บิล: "+bill,"จำนวนอาหาร: "+e.itemCount+" รายการ","ชำระเงินสำเร็จแล้ว • กรุณาตรวจรายการอาหาร"].join("\n"):["🛵 ออร์เดอร์ Delivery ใหม่ • แคชเชียร์","เลขที่บิล: "+bill,"จำนวนอาหาร: "+e.itemCount+" รายการ","ยอดรวม: "+amount+" บาท","ชำระเงินสำเร็จแล้ว • ตรวจสอบออเดอร์ก่อนส่งครัว"].join("\n");
 if(e.kind==="ocr_matched"){const r=e.ocr||{};return ["🔎 Google Vision OCR จับคู่หลักฐานอัตโนมัติ","ร้าน: "+store,"เลขที่บิล: "+bill,"จำนวนเงิน: "+amount+" บาท","บัญชีที่พบในสลิปและ Notification: "+(r.recipientSuffix||"-"),"เวลาใกล้เคียงกัน "+(r.timeDifferenceSeconds??"-")+" วินาที","ไม่พบภาพสลิปซ้ำหรือคำสั่งซื้อที่แย่งยอดเดียวกัน","สถานะ: ตรงตามเงื่อนไข OCR/Notification แต่ยังไม่ใช่ธนาคารยืนยันการชำระ","ให้เจ้าหน้าที่ตรวจรับชำระก่อนเริ่มทำอาหาร/เรียกผู้ส่ง"].join("\n");}
 return "";
}
function textFor(entry,purpose,{includeLink=true}={}){
 if(!entry||!ALLOWED.has(purpose)||!entry.purposes.includes(purpose)||!kinds[entry.kind])return "";
 const amount=new Intl.NumberFormat("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2}).format(entry.amountSatang/100);
 const path=purpose==="kitchen_delivery"?"kitchen":purpose==="cashier_delivery"?"cashier":"admin";
 const link=SITE+"/"+path+(purpose==="admin_store"||entry.kind==="raw_bank_notice"?"":"?orderId="+encodeURIComponent(entry.orderId));
 const sourceBody=admissionBody(entry)||sourceOrderBody(entry,purpose);
 if(sourceBody)return sourceBody+(includeLink?"\n"+link:"");
 return ["PENGUIN | "+kinds[entry.kind], "ร้าน: "+(entry.storeName||entry.tenantId),
   "เลขที่บิล/อ้างอิง: "+entry.bill,
   "ยอดรายการ: "+amount+" บาท",
   ...(entry.result?["สถานะ: "+entry.result]:[]),
   "Telegram เป็นเพียงข้อความแจ้งเตือน ไม่ใช่หลักฐานธนาคาร",
   ...(includeLink?[link]:[])].join("\n");
}
function eventRef(db,entry,purpose){
 const key=createHash("sha256").update([entry.tenantId,entry.orderId,entry.kind,entry.phase||"",purpose].join("|")).digest("hex");
 return db.collection("tenants").doc(entry.tenantId).collection("telegramOutbox").doc(key);
}
async function queue(db,entry){
 if(!entry)return {queued:0,skipped:"INVALID_EVENT"};
 const tenant=await db.collection("tenants").doc(entry.tenantId).get();
 if(tenant.data()?.active!==true)return {queued:0,skipped:"TENANT_INACTIVE"};
 entry=await withStoreName(db,entry,tenant.data());
 let queued=0;
 for(const purpose of entry.purposes){
  const config=(await channels.channel(db,entry.tenantId,purpose).get()).data()||{};
  if(!channels.visible(purpose,config).enabled)continue;
  const text=textFor(entry,purpose);if(!text)continue;
  const ref=eventRef(db,entry,purpose);
  try{
   await ref.create({tenantId:entry.tenantId,purpose,orderId:entry.orderId,
    kind:entry.kind,phase:entry.phase||"",text,status:"pending",
    createdAt:FieldValue.serverTimestamp()});
   queued++;
  }catch(error){
   if(error?.code===6||error?.code==="already-exists")continue;
   throw error;
  }
 }
 return {queued};
}
async function deliver(db,tenantId,eventId,fetcher=fetch){
 if(!ID.test(tenantId||"")||!/^[a-f0-9]{64}$/.test(eventId||""))
   return {sent:false,reason:"INVALID_EVENT"};
 const ref=db.collection("tenants").doc(tenantId).collection("telegramOutbox").doc(eventId);
 const row=await db.runTransaction(async tx=>{
  const snap=await tx.get(ref),current=snap.data();
  if(!current||current.status!=="pending"||current.tenantId!==tenantId||
    !ALLOWED.has(current.purpose)||!Object.hasOwn(kinds,current.kind))
    return null;
  tx.update(ref,{status:"dispatching",attemptedAt:FieldValue.serverTimestamp()});
  return current;
 });
 if(!row)return {sent:false,reason:"NOT_PENDING"};
 try{
  const [tenant,config]=await Promise.all([
   db.collection("tenants").doc(tenantId).get(),
   channels.channel(db,tenantId,row.purpose).get(),
  ]);
  const settings=config.data()||{};
  if(tenant.data()?.active!==true||!channels.visible(row.purpose,settings).enabled)
   throw Error("CHANNEL_DISABLED");
  const token=secrets.decryptToken(settings.tokenEncrypted);
  await channels.sendTelegram(token,settings.chatId,row.text,fetcher);
  await ref.update({status:"sent",sentAt:FieldValue.serverTimestamp()});
  return {sent:true};
 }catch{
  // A request timeout is ambiguous: do not auto-retry or double-send.
  await ref.update({status:"unconfirmed",unconfirmedAt:FieldValue.serverTimestamp()});
  return {sent:false,reason:"UNCONFIRMED"};
 }
}
const snapshot=event=>({before:event.data?.before?.exists?event.data.before.data():null,
 after:event.data?.after?.exists?event.data.after.data():null});
exports.notifyTenantTelegramDelivery=onDocumentWritten({
 document:"tenants/{tenantId}/orders/{orderId}",region:REGION,memory:"256MiB",cpu:"gcf_gen1",maxInstances:2,retry:true,
},async event=>{
 const {tenantId,orderId}=event.params||{},row=snapshot(event);
 return Promise.all(orderEvents(tenantId,orderId,row.before,row.after).map(entry=>queue(getFirestore(),entry)));
});
exports.notifyTenantTelegramWalletTopup=onDocumentWritten({
 document:"tenants/{tenantId}/lalamoveWalletTopups/{topupId}",region:REGION,
},async event=>{
 const row=snapshot(event),{tenantId,topupId}=event.params||{};
 return queue(getFirestore(),financeEvent(tenantId,topupId,"wallet_topup",row.before,row.after));
});
exports.notifyTenantTelegramRevenueShare=onDocumentWritten({
 document:"tenants/{tenantId}/revenueSharePayments/{paymentId}",region:REGION,
},async event=>{
 const row=snapshot(event),{tenantId,paymentId}=event.params||{};
 return queue(getFirestore(),financeEvent(tenantId,paymentId,"revenue_share",row.before,row.after));
});
exports.notifyTenantTelegramHybridPlatformFee=onDocumentWritten({
 document:"tenants/{tenantId}/hybridBillingPaymentAttempts/{attemptId}",region:REGION,
},async event=>{
 const row=snapshot(event),{tenantId,attemptId}=event.params||{};
 return queue(getFirestore(),financeEvent(tenantId,attemptId,"hybrid_platform_fee",row.before,row.after));
});
exports.deliverTenantTelegramEvent=onDocumentCreated({
 document:"tenants/{tenantId}/telegramOutbox/{eventId}",
 region:REGION,secrets:[telegramKey],timeoutSeconds:25,memory:"256MiB",cpu:"gcf_gen1",maxInstances:2,
},async event=>deliver(getFirestore(),event.params.tenantId,event.params.eventId));
exports._privateForTests={satang,orderEvent,orderEvents,financeEvent,textFor,admissionBody,sourceOrderBody,withStoreName,eventRef,queue,deliver};
