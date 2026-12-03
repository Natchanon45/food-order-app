"use strict";
// Source cashier bank reconciliation: explicit human attestation, not auto-payment.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const qr=require("./payment-companion-qr-policy");
const bank=require("./payment-companion-policy");
const receiver=require("./platform-connect-receiver-policy");
const {hasCourierReservation}=require("./cashier-safe-order-policy");
const {admitted}=require("./kitchen-order-policy");
const {enabled}=require("./pg-connect-delivery-admission");
const deliveryReceipt=require("./m7-delivery-receipt-evidence");
const NOTE="cashier_checked_actual_store_bank_account";
const fail=(code,message)=>{throw new HttpsError(code,message);};
function eligible(o){
 return o?.kitchenAdmissionSource==="bank_notification_merchant_risk"&&
 o.companionKitchenRelease?.purpose==="uat_merchant_risk_kitchen_only"&&
 o.paymentStatus==="pending_verification"&&admitted(o)&&
 ["pending","accepted","cooking","ready"].includes(o.status)&&
 !o.paidAt&&!o.paymentSlipPath&&!o.slipEvidenceSha256&&!o.financialReviewRequired&&
 !hasCourierReservation(o);
}
function checkEvidence(o,n,claim,store,link,tenantId,orderId){
 const r=o.companionKitchenRelease,current=receiver.receiver(store,"tenant");
 if(!eligible(o)||o.tenantId!==tenantId||!receiver.view(current,link).confirmed||
 r.receiverRevision!==link.revision||r.bankCode!==current.bankCode||r.accountLast4!==current.accountLast4||
 qr.storeQrRevision(store)!==o.paymentQrReceiverRevision||qr.payee(store.data())!==o.promptPayQRRecipientId||
 !n||n.id!==r.notificationId||n.scope!=="tenant"||n.tenantId!==tenantId||
 !qr.SHA.test(n.eventId||"")||n.kitchenAdmitted!==true||n.receiverRevision!==r.receiverRevision||
 n.source!==r.source||bank.sources[n.source]!==r.bankCode||n.receiverSuffix!=="X-"+r.accountLast4||
 n.amountSatang!==qr.satang(o.totalAmount)||r.amountSatang!==n.amountSatang||
 n.timeBasis!==r.timeBasis||new Date(n.receivedMs).toISOString()!==r.noticeReceivedAtUTC||
 new Date(n.observedMs).toISOString()!==r.deviceObservedAtUTC||
 (n.timeBasis==="device_observed_only"?r.bankTimeUTC!==undefined:new Date(n.bankMs).toISOString()!==r.bankTimeUTC)||
 claim?.tenantId!==tenantId||claim.orderId!==orderId||claim.noticeId!==r.notificationId)
 return false;
 return true;
}
async function reconcile(db,request){
 if(!request.auth?.uid)fail("unauthenticated","AUTH_REQUIRED");
 const data=request.data||{},uid=request.auth.uid;
 if(Object.keys(data).sort().join(",")!=="confirmationNote,orderId"||!qr.ID.test(data.orderId||"")||data.confirmationNote!==NOTE)
 fail("invalid-argument","BANK_RECONCILE_ATTESTATION_REQUIRED");
 const orderId=data.orderId;
 return db.runTransaction(async tx=>{
  const p=(await tx.get(db.collection("users").doc(uid))).data();
  if(p?.active!==true||!["owner","admin","cashier"].includes(p.role)||!qr.ID.test(p.tenantId||"")||
   (p.emailVerificationRequired===true&&request.auth.token?.email_verified!==true))
   fail("permission-denied","BANK_RECONCILE_PERMISSION_REQUIRED");
  const tenantId=p.tenantId;
  if(!enabled(tenantId))fail("failed-precondition","BANK_RECONCILE_NOT_ENABLED");
  const tenant=db.collection("tenants").doc(tenantId),orderRef=tenant.collection("orders").doc(orderId);
  const root=db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(tenantId);
  const auditRef=tenant.collection("cashierPgConnectReconciliations").doc(orderId);
  const [t,o,s,m,a]=await tx.getAll(tenant,orderRef,tenant.collection("settings").doc("store"),root,auditRef);
  const shop=t.data(),order=o.data(),prior=a.data();
  if(shop?.active!==true||shop.operationalSuspended===true||shop.revenueShareSuspended===true||
   ["expired","suspended"].includes(shop.subscriptionStatus)||shop.status==="suspended")
   fail("permission-denied","BANK_RECONCILE_PERMISSION_REQUIRED");
  if(prior&&prior.tenantId===tenantId&&prior.orderId===orderId&&order?.paymentStatus==="paid"&&order.cashierManualBankReceiptAttested===true)
   return {id:orderId,paymentStatus:"paid",bankReceiptAttested:true};
  if(prior||!eligible(order)||!qr.SHA.test(order.companionKitchenRelease.notificationId||""))
   fail("failed-precondition","BANK_RECONCILE_NOT_ELIGIBLE");
  const notice=(await tx.get(root.collection("notices").doc(order.companionKitchenRelease.notificationId))).data();
  if(!qr.SHA.test(notice?.eventId||""))fail("failed-precondition","BANK_RECONCILE_NOTICE_INVALID");
  const claim=(await tx.get(root.collection("deliveryNoticeClaims").doc(notice.eventId))).data();
  let verified=false;
  try{verified=checkEvidence(order,notice,claim,s,m.data()?.receiverBinding,tenantId,orderId);}catch{}
  if(!verified)fail("failed-precondition","BANK_RECONCILE_NOTICE_CHANGED");
  const review={status:"reconciled",reviewedBy:uid,reviewedAtUTC:new Date().toISOString(),
   bankReceiptConfirmed:true,source:"cashier_confirmed_bank_receipt",notificationId:notice.id,
   confirmationNote:NOTE,alreadyKitchenReleased:true};
  deliveryReceipt.append(tx,tenant,{tenantId,orderId,order,rail:"cashier_pg_connect",actorUid:uid,auditId:auditRef.id,decidedAt:review.reviewedAtUTC});
  tx.create(auditRef,{...review,tenantId,orderId,amountSatang:notice.amountSatang,reviewedByRole:p.role});
  tx.update(orderRef,{paymentStatus:"paid",paymentReviewRequired:false,cashierManualBankReceiptAttested:true,
   bankManualReview:review,paidAt:FieldValue.serverTimestamp(),paymentReceivedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
  return {id:orderId,paymentStatus:"paid",bankReceiptAttested:true};
 });
}
exports.reconcileCashierPgConnect=onCall({region:"asia-southeast1",timeoutSeconds:30,memory:"256MiB",cpu:"gcf_gen1",maxInstances:2},request=>reconcile(getFirestore(),request));
exports.__test={eligible,checkEvidence,reconcile};
