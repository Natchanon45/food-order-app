"use strict";
// Operational admission only, scoped to the explicitly configured test tenant.
// The existing legacy companion UAT gates and central wallet route are untouched.
const qr=require("./payment-companion-qr-policy");
const bank=require("./payment-companion-policy");
const receiver=require("./platform-connect-receiver-policy");
const {FieldValue}=require("firebase-admin/firestore");
const MIN=60000;
const pos=require("./quick-order-pg-connect");
function enabled(tenantId,env=process.env){
 const project=env.GCLOUD_PROJECT||env.GCP_PROJECT||"";
 return !!project&&!project.startsWith("demo-")&&env.FUNCTIONS_EMULATOR!=="true"&&
 !env.FIRESTORE_EMULATOR_HOST&&!env.FIREBASE_AUTH_EMULATOR_HOST&&
 env.PENGUIN_PG_CONNECT_TEST_PROJECT_ID===project&&
 qr.ID.test(tenantId||"")&&env.PENGUIN_PG_CONNECT_TEST_TENANT_ID===tenantId;
}
function windowOf(o){
 const created=o.createdAt?.toMillis?.(),start=Date.parse(o.paymentQrStartedAtUTC||""),end=Date.parse(o.paymentQrExpiresAtUTC||"");
 return Number.isFinite(created)&&Number.isFinite(start)&&Number.isFinite(end)&&end-start===5*MIN&&start>=created-2*MIN&&start<=created+MIN?{created,start,end}:null;
}
function timeMatch(n,w,now){
 if(!w||!Number.isFinite(n.observedMs)||!Number.isFinite(n.receivedMs)||n.receivedMs>now+2000||n.receivedMs<n.observedMs)return false;
 if(n.timeBasis==="device_observed_only")return n.source.startsWith("line_")&&now<w.end&&w.end-w.created<=6*MIN&&
 n.observedMs>=w.created&&n.observedMs<=w.end&&n.receivedMs<=w.end&&n.receivedMs-n.observedMs<=MIN;
 if(n.timeBasis!=="bank_display_time"||!Number.isFinite(n.bankMs)||now>w.end+MIN)return false;
 if(n.bankMs>=w.created&&n.bankMs<=w.end&&n.receivedMs>=n.bankMs&&n.receivedMs<=w.end+MIN)return true;
 return n.source==="line_scb_connect"&&n.bankMs===Math.floor(w.created/MIN)*MIN&&n.bankMs<w.created&&
 n.observedMs>=w.created&&n.observedMs<n.bankMs+2*MIN&&n.observedMs<=w.end&&
 n.receivedMs<=w.end&&n.receivedMs-n.observedMs<=MIN&&
 (n.observedMs<n.bankMs+MIN||now<w.end);
}
function amountMatches(o,n){
 try{return qr.satang(o.totalAmount)===n.amountSatang;}catch{return false;}
}
function pick({orders,notices,notice,store,link,tenantId,now}){
 const current=receiver.receiver(store,"tenant");
 if(!receiver.view(current,link).confirmed||!Number.isSafeInteger(link.confirmedMs)||
 !bank.receiver(store.data()).storePaymentReady||notice.receiverRevision!==link.revision||
 bank.sources[notice.source]!==current.bankCode||notice.receiverSuffix!=="X-"+current.accountLast4||
 notice.receivedMs<link.confirmedMs||notice.observedMs<link.confirmedMs)return null;
 // Include even paid overlapping QR orders for partial LINE observations;
 // a reused preview cannot be assigned to a different customer's bill.
 const competitors=orders.filter(({order:o})=>o.tenantId===tenantId&&o.orderType==="delivery"&&
 o.paymentMethod==="promptpay"&&o.paymentQrMode==="confirmed_order_5m"&&o.status!=="cancelled"&&
 amountMatches(o,notice)&&timeMatch(notice,windowOf(o),now));
 if(competitors.length!==1)return null;
 const candidate=competitors[0],o=candidate.order,w=windowOf(o);
 if(!["self","lalamove"].includes(o.deliveryProvider)||o.status!=="pending"||o.paymentStatus!=="pending_verification"||
 o.paymentQrSlipFallbackStatus!=="not_required"||o.paymentSlipPath||o.slipEvidenceSha256||
 o.bankSlipRecheck==="requested"||o.kitchenReleasedAt||o.companionKitchenRelease||
 w.created<link.confirmedMs||qr.storeQrRevision(store)!==o.paymentQrReceiverRevision)return null;
 try{if(qr.payee(store.data())!==o.promptPayQRRecipientId)return null;}catch{return null;}
 const competingNotices=notices.filter(n=>n.amountSatang===notice.amountSatang&&
 n.receiverSuffix===notice.receiverSuffix&&bank.sources[n.source]===current.bankCode&&
 n.receiverRevision===link.revision&&timeMatch(n,w,now));
 if(competingNotices.length!==1||competingNotices[0].id!==notice.id)return null;
 return {candidate,current};
}
async function prepare(tx,db,{tenantId,ref,meta,notice,now}){
 if(!enabled(tenantId))return null;
 const tenant=db.collection("tenants").doc(tenantId);
 const [store,orders,notices,claim,posDrafts]=await Promise.all([
  tx.get(tenant.collection("settings").doc("store")),
  tx.get(tenant.collection("orders").where("createdAt",">=",new Date(now-15*MIN)).orderBy("createdAt","desc").limit(201)),
  tx.get(ref.collection("notices").where("receivedMs",">=",now-15*MIN).orderBy("receivedMs","desc").limit(201)),
  tx.get(ref.collection("deliveryNoticeClaims").doc(notice.eventId)),
  pos.enabled(process.env)?tx.get(tenant.collection("quickOrderPaymentDrafts").where("createdAt",">=",new Date(now-15*MIN)).orderBy("createdAt","desc").limit(201)):Promise.resolve(null),
 ]);
 if(claim.exists||orders.size>200||notices.size>200||(posDrafts&&posDrafts.size>200))return null;
 now=Date.now();
 if(posDrafts){
  const selection=pos.pick({drafts:posDrafts.docs.map(d=>({ref:d.ref,order:d.data()})),orders:orders.docs.map(d=>({ref:d.ref,id:d.id,order:d.data()})),
   notices:[...notices.docs.map(d=>d.data()),notice],notice,store,link:meta.receiverBinding,tenantId,now,timeMatch,deliveryWindow:windowOf});
  if(selection.blocked)return selection.selected?pos.prepareClaim(tx,claim,selection.selected,notice,now):null;
 }
 const selected=pick({orders:orders.docs.map(d=>({ref:d.ref,id:d.id,order:d.data()})),notices:[...notices.docs.map(d=>d.data()),notice],notice,store,link:meta.receiverBinding,tenantId,now});
 if(!selected)return null;
 const {candidate,current}=selected;
 const partial=notice.timeBasis==="device_observed_only",w=windowOf(candidate.order);
 const release={status:"admitted_unverified",notificationId:notice.id,source:notice.source,
  bankCode:current.bankCode,accountLast4:current.accountLast4,amountSatang:notice.amountSatang,
  receiverRevision:notice.receiverRevision,admittedAtMs:now,purpose:"uat_merchant_risk_kitchen_only",
  matchMode:partial?"qr_partial_observed":"qr_after_order",
  timeBasis:notice.timeBasis,deviceObservedAtUTC:new Date(notice.observedMs).toISOString(),
  noticeReceivedAtUTC:new Date(notice.receivedMs).toISOString(),
  ...(partial?{}:{bankTimeUTC:new Date(notice.bankMs).toISOString()}),
  timeDifferenceSeconds:Math.floor((notice.observedMs-w.created)/1000),
  bankConfirmed:false,paymentVerified:false,canSettleInvoice:false,canDispatchRider:false};
 // Return a write phase only after ALL transaction reads have completed.
 return {orderId:candidate.id,billNo:candidate.order.billNo||candidate.id,commit(){
  tx.create(claim.ref,{tenantId,orderId:candidate.id,noticeId:notice.id,createdAtMs:now});
  tx.update(candidate.ref,{companionKitchenRelease:release,kitchenAdmissionSource:"bank_notification_merchant_risk",
   companionKitchenAdmittedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
 }};
}
module.exports={enabled,prepare,pick,timeMatch,windowOf};
