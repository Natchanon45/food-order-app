"use strict";
// Read-only port of the source owner observer, using the active PG Connect store.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const bank=require("./payment-companion-policy");
const receiver=require("./platform-connect-receiver-policy");
const admission=require("./pg-connect-delivery-admission");
const P=require("./lk-shop-policy");
const flags={paymentVerified:false,bankConfirmed:false,canReleaseKitchen:false,canSettleInvoice:false};
const roles=["admin_store","cashier_delivery","kitchen_delivery"];
const iso=ms=>Number.isFinite(ms)?new Date(ms).toISOString():null;
const str=(v,max=128)=>typeof v==="string"?v.slice(0,max):"";
function dataRows(snap){return snap.docs.map(d=>({...d.data(),id:d.id}));}
function projectNotice(n,confirmed){
 if(!bank.HEX.test(n.id||"")||!Number.isSafeInteger(n.amountSatang)||n.amountSatang<=0||
    !Number.isFinite(n.receivedMs)||!Number.isFinite(n.observedMs)||
    n.scope!=="tenant"||!Object.hasOwn(bank.sources,n.source||""))return null;
 const partial=n.timeBasis==="device_observed_only";
 return {id:n.id,deviceId:str(n.deviceId),deviceLabel:str(n.deviceLabel),source:n.source,
  amountSatang:n.amountSatang,receiverSuffix:/^X-\d{4}$/.test(n.receiverSuffix||"")?n.receiverSuffix:"",
  bankTimeUTC:partial?null:iso(n.bankMs),deviceObservedUTC:iso(n.observedMs),
  receivedUTC:iso(n.receivedMs),timeBasis:partial?"device_observed_only":"bank_display_time",
  cashierPaymentConfirmed:confirmed.has(n.id),...flags};
}
function confirmedNoticeIds(orders,audits,tenantId){
 const map=new Map(orders.map(o=>[o.id,o]));
 return new Set(audits.filter(a=>{
  const o=map.get(a.orderId);
  return a.tenantId===tenantId&&a.id===a.orderId&&a.status==="reconciled"&&
   a.source==="cashier_confirmed_bank_receipt"&&a.bankReceiptConfirmed===true&&
   o?.tenantId===tenantId&&o.paymentStatus==="paid"&&o.cashierManualBankReceiptAttested===true&&
   o.bankManualReview?.notificationId===a.notificationId&&o.companionKitchenRelease?.notificationId===a.notificationId;
 }).map(a=>a.notificationId));
}
function matchesFor(orders,notices,store,meta,tenantId,truncated){
 const current=receiver.receiver(store,"tenant"),cfg=receiver.view(current,meta.receiverBinding);
 const recipient={...bank.receiver(store.data()),storePaymentReady:cfg.confirmed&&bank.receiver(store.data()).storePaymentReady};
 const candidates=orders.flatMap(o=>{
  const createdMs=o.createdAt?.toMillis?.(),amountSatang=Math.round(Number(o.totalAmount)*100);
  if(o.tenantId!==tenantId||o.orderType!=="delivery"||o.paymentMethod!=="promptpay"||
     ["paid","refunded"].includes(o.paymentStatus)||["cancelled","completed"].includes(o.status)||
     !Number.isFinite(createdMs)||!Number.isSafeInteger(amountSatang)||amountSatang<=0)return [];
  return [{id:o.id,amountSatang,createdMs,hasSlip:typeof o.paymentSlipPath==="string"&&o.paymentSlipPath.startsWith("tenants/"+tenantId+"/payment-slips/"+o.id+"/"),
   paymentQrMode:o.paymentQrMode,qrStartedMs:Date.parse(o.paymentQrStartedAtUTC||""),qrExpiryMs:Date.parse(o.paymentQrExpiresAtUTC||"")}];
 });
 const valid=notices.filter(n=>n.tenantId===tenantId&&n.scope==="tenant"&&n.timeBasis==="bank_display_time"&&
  n.receiverRevision===meta.receiverBinding?.revision&&n.receivedMs>=meta.receiverBinding?.confirmedMs);
 const byId=new Map(orders.map(o=>[o.id,o]));
 const result=bank.rank(candidates.slice(0,100),valid,recipient,{truncated:truncated||candidates.length>100});
 return result.map(row=>{
  const o=byId.get(row.orderId),release=o.companionKitchenRelease,ocr=o.companionAutoOCRReview;
  // Render only actual persisted operational/audit fields, never create a release or OCR result.
  const k=release?.status==="admitted_unverified"&&bank.HEX.test(release.notificationId||"")&&Number.isFinite(release.timeDifferenceSeconds)&&release.paymentVerified===false?
   {status:release.status,source:str(release.source,60),timeBasis:str(release.timeBasis,60),
    timeDifferenceSeconds:release.timeBasis==="bank_display_time"&&Number.isFinite(Date.parse(release.bankTimeUTC||""))?Math.trunc((o.createdAt.toMillis()-Date.parse(release.bankTimeUTC))/1000):release.timeDifferenceSeconds}:null;
  const review=ocr&&typeof ocr.status==="string"?{status:str(ocr.status,60),amountSatang:Number.isSafeInteger(ocr.amountSatang)?ocr.amountSatang:null,recipientSuffix:str(ocr.recipientSuffix,25),timeDifferenceSeconds:Number.isFinite(ocr.timeDifferenceSeconds)?ocr.timeDifferenceSeconds:null}:null;
  return {...row,orderId:str(o.billNo)||row.orderId, kitchenRelease:k,autoOCRReview:review,...flags};
 });
}
function groupInbox(rows,tenantId){
 const groups=new Map();
 for(const n of rows){
  if(n.tenantId!==tenantId||!roles.includes(n.purpose)||!["raw_bank_notice","uat_kitchen"].includes(n.eventKind)||
     !bank.HEX.test(n.id||"")||!Number.isFinite(n.createdAtMs)||typeof n.body!=="string")continue;
  const key=n.purpose+":"+n.id,existing=groups.get(key);
  if(existing&&existing.body!==n.body)throw Error("COMPANION_INBOX_CONFLICT");
  const group=existing||{id:key,kind:n.eventKind==="uat_kitchen"?"kitchen":"raw",purpose:n.purpose,body:n.body,createdUTC:iso(n.createdAtMs),recipientDevices:0,pushSent:0,unknown:false,target:""};
  group.recipientDevices++;
  if(n.pushDispatchStatus==="sent")group.pushSent++;
  else if(n.pushDispatchStatus!=="failed")group.unknown=true;
  groups.set(key,group);
 }
 return [...groups.values()].sort((a,b)=>b.createdUTC.localeCompare(a.createdUTC)).slice(0,30).map(({unknown,...g})=>({...g,pushSent:unknown?null:g.pushSent}));
}
async function inbox(db,tenantId){
 if(process.env[P.PILOT_KEY]!=="1")return {available:false,items:[]};
 const rooms=await Promise.all(roles.map(purpose=>db.collection("lkShopDevices").where("roomKey","==",P.roomKey("tenant",tenantId,purpose)).limit(13).get()));
 if(rooms.some(s=>s.size>12))throw Error("COMPANION_INBOX_LIMIT");
 const devices=rooms.flatMap(s=>s.docs).filter(d=>{const x=d.data();return x.scope==="tenant"&&x.tenantId===tenantId&&roles.includes(x.purpose);});
 const notices=await Promise.all(devices.map(async d=>{
  const rows=[];let cursor=null;
  for(let page=0;page<5;page++){
   let q=d.ref.collection("notices").orderBy("sequence","desc").limit(200);
   if(cursor)q=q.startAfter(cursor);
   const s=await q.get();
   rows.push(...dataRows(s).filter(n=>n.tenantId===tenantId&&n.purpose===d.data().purpose&&["raw_bank_notice","uat_kitchen"].includes(n.eventKind)));
   if(rows.length>=30||s.size<200)return rows.slice(0,30);
   cursor=s.docs[s.docs.length-1];
  }
  throw Error("COMPANION_INBOX_LIMIT");
 }));
 return {available:true,items:groupInbox(notices.flat(),tenantId)};
}
async function cashierConfirmedForLatest(db,root,tenant,latest,tenantId){
 const linked=latest.filter(n=>n.tenantId===tenantId&&n.scope==="tenant"&&n.kitchenAdmitted===true&&bank.HEX.test(n.eventId||"")&&bank.HEX.test(n.id||""));
 if(!linked.length)return new Set();
 const claims=await db.getAll(...linked.map(n=>root.collection("deliveryNoticeClaims").doc(n.eventId)));
 const ids=[...new Set(claims.flatMap((d,i)=>{const c=d.data();return c?.tenantId===tenantId&&c.noticeId===linked[i].id&&bank.ID.test(c.orderId||"")?[c.orderId]:[];}))];
 if(!ids.length)return new Set();
 const [orders,audits]=await Promise.all([
  db.getAll(...ids.map(id=>tenant.collection("orders").doc(id))),
  db.getAll(...ids.map(id=>tenant.collection("cashierPgConnectReconciliations").doc(id))),
 ]);
 return confirmedNoticeIds(orders.filter(d=>d.exists).map(d=>({...d.data(),id:d.id})),audits.filter(d=>d.exists).map(d=>({...d.data(),id:d.id})),tenantId);
}
async function observe(db,request){
 if(!request.auth?.uid)throw new HttpsError("unauthenticated","Authentication required");
 if(Object.keys(request.data||{}).length)throw new HttpsError("invalid-argument","No tenant override");
 const profile=(await db.collection("users").doc(request.auth.uid).get()).data();
 if(profile?.active!==true||profile.role!=="owner"||!bank.ID.test(profile.tenantId||"")||
    (profile.emailVerificationRequired===true&&request.auth.token?.email_verified!==true))
  throw new HttpsError("permission-denied","Owner required");
 const tenantId=profile.tenantId,tenant=db.collection("tenants").doc(tenantId);
 if((await tenant.get()).data()?.active!==true)throw new HttpsError("permission-denied","Active tenant required");
 const root=db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(tenantId);
 const now=Date.now();
 const [metaSnap,store,latest,recent,ordersSnap,lkHistory]=await Promise.all([
  root.get(),tenant.collection("settings").doc("store").get(),
  root.collection("notices").orderBy("receivedMs","desc").limit(50).get(),
  root.collection("notices").where("receivedMs",">=",now-2*86400000).orderBy("receivedMs","desc").limit(201).get(),
  tenant.collection("orders").where("createdAt",">=",new Date(now-2*86400000)).orderBy("createdAt","desc").limit(201).get(),
  inbox(db,tenantId).catch(()=>null),
 ]);
 const meta=metaSnap.data()||{},orders=dataRows(ordersSnap),latestRows=dataRows(latest);
 const confirmed=await cashierConfirmedForLatest(db,root,tenant,latestRows,tenantId);
 const cfg=receiver.view(receiver.receiver(store,"tenant"),meta.receiverBinding);
 const devices=(Array.isArray(meta.devices)?meta.devices:[]).filter(d=>d.enabled===true&&Number.isSafeInteger(d.expiresMs)&&d.expiresMs>now)
 .map(d=>({id:str(d.id),label:str(d.label),enabled:true}));
 const items=latestRows.filter(n=>n.tenantId===tenantId).map(n=>projectNotice(n,confirmed)).filter(Boolean);
 const bounded=recent.size>200||ordersSnap.size>200;
 const matches=matchesFor(orders,dataRows(recent),store,meta,tenantId,bounded);
 return {devices,items,matches,matchStatus:bounded?"unavailable":"android_notification_unverified",
  receiver:{enabled:cfg.confirmed,autoKitchenUAT:cfg.confirmed&&admission.enabled(tenantId),autoVisionUAT:false},
  lkHistory,...flags};
}
exports.getMerchantCompanionObserver=onCall({region:"asia-southeast1",timeoutSeconds:30,memory:"256MiB",cpu:"gcf_gen1",maxInstances:2},request=>observe(getFirestore(),request));
exports._test={observe,groupInbox,confirmedNoticeIds,projectNotice,matchesFor};
