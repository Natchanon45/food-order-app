"use strict";
// Parallel, optional LK Shop role-specific inbox/FCM fanout. No changes to
// existing Telegram, finance, cash, order-paid or Lalamove decisions.
const {onDocumentWritten,onDocumentCreated}=require("firebase-functions/v2/firestore");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {getMessaging}=require("firebase-admin/messaging");
const { _privateForTests:eventPolicy }=require("./tenant-telegram-events");
const P=require("./lk-shop-policy");
const REGION="asia-southeast1";
const active=()=>process.env[P.PILOT_KEY]==="1";
const pushActive=()=>process.env[P.PUSH_KEY]==="1";
const eventKey=(entry,purpose)=>P.hash(["lkshop","tenant",entry.tenantId,
 entry.orderId,entry.kind,entry.phase||"",purpose].join("|"));
// A sha256 event key is an idempotency key, not a chronological inbox ID.
// Assign an increasing per-device sequence in the SAME Firestore transaction
// as the new notice. Flutter's persisted cursor must not miss later messages.
async function createNotice(db,deviceRef,eventId,purpose,expectedScope,tenantId,body,kind,at){
 const ref=deviceRef.collection("notices").doc(eventId);
 return db.runTransaction(async tx=>{
  const [device,existing]=await Promise.all([tx.get(deviceRef),tx.get(ref)]);
  const row=device.data();
  if(!device.exists||row.enabled!==true||row.scope!==expectedScope||
    row.tenantId!==tenantId||row.purpose!==purpose||existing.exists)
   return false;
  const previous=row.lastNoticeSequence??0;
  if(!Number.isSafeInteger(previous)||previous<0||previous>=Number.MAX_SAFE_INTEGER)
   return false;
  const sequence=previous+1;
  tx.update(deviceRef,{lastNoticeSequence:sequence});
  tx.create(ref,{
   body,sequence,createdAtMs:at,purpose,
   eventKind:kind,tenantId,createdAt:FieldValue.serverTimestamp(),
  });
  return true;
 });
}
const kindLabels={
 pos_paid:"ออร์เดอร์หน้าร้าน · ชำระเงินสำเร็จ",
 raw_bank_notice:"ข้อความเงินเข้าตามต้นฉบับ",
 bank_intake:"ออร์เดอร์ Delivery ใหม่",
 cashier_rejected:"แคชเชียร์ไม่อนุมัติ",
 ocr_matched:"OCR จับคู่หลักฐาน",
 cod_delivered:"แจ้งเตือนตรวจสอบ COD",
 cod_created:"มีออร์เดอร์ COD ใหม่ · ยังไม่ยืนยันรับเงิน",
 pending_slip:"มีสลิป Delivery รอแคชเชียร์ตรวจสอบ",
 original_slip:"มีสลิปต้นฉบับรอตรวจสอบ",
 uat_kitchen:"ออร์เดอร์ UAT เข้าครัวเบื้องต้น · ยังไม่ยืนยันชำระ",
 paid:"สถานะคำสั่งซื้อเปลี่ยนเป็นชำระแล้วในระบบ",
 wallet_topup:"มีคำขอเติมเครดิตจัดส่งให้ตรวจสอบ",
 revenue_share:"มีรายการส่วนแบ่ง Delivery ให้ตรวจสอบ",
 hybrid_platform_fee:"มีรายการค่าบริการแพลตฟอร์มให้ตรวจสอบ",
};
async function enqueue(db,entry,{pilot=active(),at=Date.now()}={}){
 if(!pilot||!entry||!P.ID.test(entry.tenantId||"")||
   !P.ID.test(entry.orderId||"")||!kindLabels[entry.kind]||
   !Array.isArray(entry.purposes))
  return {queued:0,skipped:"INVALID_OR_DISABLED"};
 const tenant=await db.collection("tenants").doc(entry.tenantId).get();
 if(tenant.data()?.active!==true)return {queued:0,skipped:"INACTIVE_TENANT"};
 entry=await eventPolicy.withStoreName(db,entry,tenant.data());
 let queued=0;
 for(const purpose of new Set(entry.purposes)){
  if(!P.purposeValid("tenant",purpose))continue;
  const key=P.roomKey("tenant",entry.tenantId,purpose);
  const devices=await db.collection("lkShopDevices")
   .where("roomKey","==",key).limit(12).get();
  for(const doc of devices.docs){
   const device=doc.data();
   if(device?.enabled!==true||device.scope!=="tenant"||
      device.tenantId!==entry.tenantId||device.purpose!==purpose)continue;
   if(await createNotice(db,doc.ref,eventKey(entry,purpose),purpose,
     "tenant",entry.tenantId,eventPolicy.textFor(entry,purpose,{includeLink:false}).slice(0,1700),entry.kind,at))queued++;
  }
 }
 return {queued};
}
async function sendPush(db,deviceId,eventId,{pilot=active(),push=pushActive(),
 messaging=getMessaging()}={}){
 if(!pilot||!push)return {sent:false,reason:"PUSH_NOT_ENABLED"};
 if(!P.ID.test(deviceId||"")||!P.HEX.test(eventId||""))
  return {sent:false,reason:"INVALID_ID"};
 const ref=db.collection("lkShopDevices").doc(deviceId);
 const dev=(await ref.get()).data();
 if(!dev||dev.enabled!==true||!P.purposeValid(dev.scope,dev.purpose)||
    !P.FCM.test(dev.fcmToken||""))
  return {sent:false,reason:"DEVICE_NOT_READY"};
 if(dev.scope==="tenant"){
  const tenant=(await db.collection("tenants").doc(dev.tenantId).get()).data();
  if(tenant?.active!==true)return {sent:false,reason:"TENANT_INACTIVE"};
 }
 const noticeRef=ref.collection("notices").doc(eventId);
 const notice=(await noticeRef.get()).data();
 if(!notice||notice.purpose!==dev.purpose||notice.tenantId!==dev.tenantId)
  return {sent:false,reason:"NOTICE_NOT_OWNED"};
 if(!Number.isSafeInteger(notice.sequence)||notice.sequence<1)
  return {sent:false,reason:"NOTICE_SEQUENCE_INVALID"};
 // Scope this change to the existing Superadmin financial inbox. Claim the
 // dispatch atomically before sending. Ambiguous FCM responses are never
 // retried automatically: the original inbox item remains available.
 const platformFinance=dev.scope==="platform"&&dev.purpose==="superadmin_slip_manual";
 const merchantObservation=dev.scope==="tenant"&&["raw_bank_notice","uat_kitchen","pos_paid"].includes(notice.eventKind);
 let target=dev;
 if(platformFinance){
  const claim=await db.runTransaction(async tx=>{
   const [deviceSnap,noticeSnap]=await Promise.all([tx.get(ref),tx.get(noticeRef)]);
   const current=deviceSnap.data(),item=noticeSnap.data();
   if(current?.enabled!==true||current.scope!=="platform"||
      current.purpose!=="superadmin_slip_manual"||current.tenantId!=="global"||
      !P.FCM.test(current.fcmToken||"")||item?.purpose!==current.purpose||
      item.tenantId!==current.tenantId||item.sequence!==notice.sequence)
    return {reason:"DEVICE_OR_NOTICE_CHANGED"};
   if(item.pushDispatchStatus!==undefined)return {reason:"PUSH_ALREADY_ATTEMPTED"};
   tx.update(noticeRef,{pushDispatchStatus:"dispatching",pushAttemptedAt:FieldValue.serverTimestamp()});
   return {device:current};
  });
  if(!claim.device)return {sent:false,reason:claim.reason};
  target=claim.device;
 }
 try{
  await messaging.send({
   token:target.fcmToken,
   notification:{title:"PG Notify",
    body:"คุณมีการแจ้งเตือนใหม่ เปิดแอปเพื่อดูรายละเอียด"},
   data:{eventId:String(notice.sequence)},
   android:{priority:"high",notification:{channelId:"lkshop_staff_alerts_v2"}},
   apns:{payload:{aps:{sound:"default"}}},
  });
  if(platformFinance)await noticeRef.update({pushDispatchStatus:"sent",pushSentAt:FieldValue.serverTimestamp()});
  else if(merchantObservation)await noticeRef.update({pushDispatchStatus:"sent",pushSentAt:FieldValue.serverTimestamp()}).catch(()=>{});
  return {sent:true};
 }catch{
  // Neither token, response payload nor financial information is logged.
  if(platformFinance)await noticeRef.update({pushDispatchStatus:"unconfirmed",
   pushUnconfirmedAt:FieldValue.serverTimestamp()}).catch(()=>{});
  else if(merchantObservation)await noticeRef.update({pushDispatchStatus:"unconfirmed",pushUnconfirmedAt:FieldValue.serverTimestamp()}).catch(()=>{});
  return {sent:false,reason:"FCM_SEND_UNCONFIRMED"};
 }
}
const docs=event=>({
 before:event.data?.before?.exists?event.data.before.data():null,
 after:event.data?.after?.exists?event.data.after.data():null,
});
// Source Superadmin finance room is a distinct global scope. Classification
// reuses the existing server finance status policy without requiring Telegram
// to be enabled. Only generic text is stored; no bank figures or slip paths.
const { _privateForTests:platformPolicy }=require("./platform-telegram-finance-events");
async function enqueuePlatform(db,event,{pilot=active(),at=Date.now()}={}){
 if(!pilot||!event||!P.HEX.test(event.id||""))
  return {queued:0,skipped:"INVALID_OR_DISABLED"};
 const room=P.roomKey("platform","global","superadmin_slip_manual");
 const devices=await db.collection("lkShopDevices").where("roomKey","==",room)
  .limit(12).get();
 let queued=0;
 for(const doc of devices.docs){
  const device=doc.data();
  if(device.enabled!==true||device.scope!=="platform"||
    device.purpose!=="superadmin_slip_manual")continue;
  if(await createNotice(db,doc.ref,P.hash("lkshop-platform|"+event.id),
    "superadmin_slip_manual","platform","global",
    platformPolicy.walletNoticeBody(event),
    "financial_review",at))queued++;
 }
 return {queued};
}
for(const [name,collection,idName,kind] of [
 ["notifyLKShopPlatformWalletTopup","lalamoveWalletTopups","topupId","wallet_topup"],
 ["notifyLKShopPlatformRevenueShare","revenueSharePayments","paymentId","delivery_share"],
]){
 exports[name]=onDocumentWritten({
  document:"tenants/{tenantId}/"+collection+"/{"+idName+"}",
  region:REGION,
 },async event=>{
  if(!active())return;
  const record=docs(event);
  const item=platformPolicy.classifyChange(kind,{
   tenantId:event.params.tenantId,receiptId:event.params[idName],
  },record.before,record.after);
  return enqueuePlatform(getFirestore(),item);
 });
}
exports.notifyLKShopTenantOrder=onDocumentWritten({
 document:"tenants/{tenantId}/orders/{orderId}",region:REGION,memory:"256MiB",cpu:"gcf_gen1",maxInstances:2,retry:true,
},async event=>{
 if(!active())return;
 const row=docs(event);
 return Promise.all(eventPolicy.orderEvents(event.params.tenantId,event.params.orderId,row.before,row.after).map(entry=>enqueue(getFirestore(),entry)));
});
for(const [name,collection,idName,kind] of [
 ["notifyLKShopWalletTopup","lalamoveWalletTopups","topupId","wallet_topup"],
 ["notifyLKShopRevenueShare","revenueSharePayments","paymentId","revenue_share"],
 ["notifyLKShopHybridPlatformFee","hybridBillingPaymentAttempts","attemptId","hybrid_platform_fee"],
]){
 exports[name]=onDocumentWritten({
  document:"tenants/{tenantId}/"+collection+"/{"+idName+"}",
  region:REGION,
 },async event=>{
  if(!active())return;
  const row=docs(event);
  return enqueue(getFirestore(),eventPolicy.financeEvent(
   event.params.tenantId,event.params[idName],kind,row.before,row.after));
 });
}
exports.pushLKShopNotice=onDocumentCreated({
 document:"lkShopDevices/{deviceId}/notices/{eventId}",
 region:REGION,timeoutSeconds:20,
},event=>sendPush(getFirestore(),event.params.deviceId,event.params.eventId));
exports._privateForTests={enqueue,enqueuePlatform,sendPush,eventKey,createNotice,kindLabels};
