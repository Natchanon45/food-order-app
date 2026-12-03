"use strict";
// Signed cashier decision: an uploaded image is not proof of funds. Approval
// requires an explicit actual-bank-receipt attestation and original evidence.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {getStorage}=require("firebase-admin/storage");
const {createHash}=require("node:crypto");
const {ID,SHA,configuredTenant,storeQrRevision,payee}=require("./payment-companion-qr-policy");
const {receiverRevision}=require("./payment-companion-receiver");
const {hasCourierReservation,moneyCents}=require("./cashier-safe-order-policy");
const deliveryReceipt=require("./m7-delivery-receipt-evidence");
const fail=(code,message)=>{throw new HttpsError(code,message);};
function input(data){
 if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).sort().join(",")!=="orderId,reason"||
    typeof data.orderId!=="string"||!ID.test(data.orderId)||typeof data.reason!=="string")
  fail("invalid-argument","CASHIER_REJECT_INPUT_INVALID");
 const reason=data.reason.trim();
 if([...reason].length<5||[...reason].length>500)fail("invalid-argument","CASHIER_REJECT_REASON_REQUIRED");
 return {orderId:data.orderId,reason};
}
function actor(profile,request){
 if(profile?.active!==true||!["owner","admin","cashier"].includes(profile.role)||!ID.test(profile.tenantId||"")||
   (profile.emailVerificationRequired===true&&request.auth?.token?.email_verified!==true))
  fail("permission-denied","CASHIER_REJECT_PERMISSION_REQUIRED");
 return profile.tenantId;
}
function eligible(order,tenantId,orderId){
 return order?.tenantId===tenantId&&order.orderType==="delivery"&&order.deliveryProvider==="lalamove"&&
   order.status==="pending"&&order.paymentStatus==="pending_verification"&&order.paymentMethod==="promptpay"&&
   order.paymentQrMode==="confirmed_order_5m"&&order.paymentQrSlipFallbackStatus==="submitted"&&
   order.paymentReviewRequired===true&&order.slipCheckStatus==="manual_review"&&
   typeof order.paymentSlipPath==="string"&&new RegExp("^tenants/"+tenantId+"/payment-slips/"+orderId+"/[A-Za-z0-9._-]{1,140}$").test(order.paymentSlipPath)&&
   SHA.test(order.paymentQrReceiverRevision||"")&&moneyCents(order.totalAmount)>0&&
   !order.bankTransferReviewFlow&&!order.paidAt&&!order.kitchenReleasedAt&&!order.companionKitchenRelease&&
   !order.companionKitchenAdmittedAt&&!order.companionAutoOCRReview&&!order.slipVerifiedAt&&
   !order.financialReviewRequired&&!order.lalamoveOrderId&&!order.lalamoveDispatchPlacedAt&&
   !order.lalamoveDriverId&&!order.lalamoveShareLink&&!hasCourierReservation(order)&&
   !["placing","confirmation_unknown","placed"].includes(String(order.lalamoveDispatchAttemptState||"").toLowerCase())&&
   !["placing","confirmation_unknown","placed"].includes(String(order.lalamoveDispatchStatus||"").toLowerCase())&&
   Array.isArray(order.items)&&order.items.length>0&&
   !order.items.some(row=>row?.served||row?.cooking||row?.prepared);
}
function checkEvidence(audit,claim,tenantId,orderId,path,hash){
 if(audit?.tenantId!==tenantId||audit.orderId!==orderId||audit.slipPath!==path||
   audit.slipSha256!==hash||audit.reason!=="expired"||audit.verification!=="unverified"||audit.paymentVerified!==false||
   audit.kitchenReleased!==false||claim?.tenantId!==tenantId||claim.orderId!==orderId)
  fail("failed-precondition","CASHIER_REJECT_ORIGINAL_UNCONFIRMED");
}
async function readOriginal(path,tenantId,orderId){
 try{
  const file=getStorage().bucket().file(path),[metadata]=await file.getMetadata();
  const size=Number(metadata.size);
  if(!Number.isSafeInteger(size)||size<=0||size>8*1024*1024||
    !/^image\/(?:jpeg|png|webp)$/.test(metadata.contentType||"")||
    metadata.metadata?.tenantId!==tenantId||metadata.metadata?.orderId!==orderId)throw Error("invalid");
  const [bytes]=await file.download();
  if(bytes.length!==size)throw Error("invalid");
  return createHash("sha256").update(bytes).digest("hex");
 }catch{fail("failed-precondition","CASHIER_REJECT_ORIGINAL_UNCONFIRMED");}
}
function approvalInput(data){
 if(!data||Object.keys(data).sort().join(",")!=="bankReceiptConfirmed,orderId"||data.bankReceiptConfirmed!==true||typeof data.orderId!=="string"||!ID.test(data.orderId))
  fail("invalid-argument","CASHIER_APPROVE_BANK_ATTESTATION_REQUIRED");
 return {orderId:data.orderId,reason:"cashier_verified_actual_bank_receipt"};
}
function publicReceiverMatches(order,store){
 try{return Boolean(storeQrRevision(store)&&storeQrRevision(store)===order?.paymentQrReceiverRevision&&payee(store.data())===order.promptPayQRRecipientId);}catch{return false;}
}
async function decide(db,request,{readHash=readOriginal,allowedTenant=configuredTenant()}={},approve=false){
 if(!request.auth?.uid)fail("unauthenticated","AUTH_REQUIRED");
 const {orderId,reason}=approve?approvalInput(request.data):input(request.data),uid=request.auth.uid;
 const profileRef=db.collection("users").doc(uid);
 const tenantId=actor((await profileRef.get()).data(),request);
 const tenant=db.collection("tenants").doc(tenantId),ref=tenant.collection("orders").doc(orderId);
 const original=tenant.collection("paymentCompanionLateSlipAudit").doc(orderId);
 const decision=tenant.collection("cashierLateSlipRejectionAudit").doc(orderId);
 const storeRef=tenant.collection("settings").doc("store");
 const initial=(await ref.get()).data(),prior=(await decision.get()).data();
 // Public confirmed-order QR now exists outside the old pilot. Keep legacy
 // orders gated, but allow current server-issued public QR orders.
 if(allowedTenant!==tenantId&&!publicReceiverMatches(initial,await storeRef.get()))
  fail("failed-precondition","CASHIER_REJECT_PILOT_DISABLED");
 // A retry does not need to re-download a retained slip. The transaction
 // validates the prior audit and current order before returning success.
 let hash;
 if(!prior){
  if(!eligible(initial,tenantId,orderId))fail("failed-precondition","CASHIER_REJECT_NOT_ELIGIBLE");
  hash=await readHash(initial.paymentSlipPath,tenantId,orderId);
  if(!SHA.test(hash||""))fail("failed-precondition","CASHIER_REJECT_ORIGINAL_UNCONFIRMED");
 }
 return db.runTransaction(async tx=>{
  const [p,t,o,a,d,provider,store]=await Promise.all([
   tx.get(profileRef),tx.get(tenant),tx.get(ref),tx.get(original),tx.get(decision),
   tx.get(tenant.collection("deliverySlipChecks").doc(orderId)),tx.get(storeRef)
  ]);
  const profile=p.data(),shop=t.data(),order=o.data(),audit=a.data(),previous=d.data();
  if(actor(profile,request)!==tenantId||shop?.active!==true||
    !["both","restaurant_cafe"].includes(shop.businessType||"both")||
    shop.operationalSuspended===true||shop.revenueShareSuspended===true||
    ["expired","suspended"].includes(shop.subscriptionStatus)||shop.status==="suspended")
   fail("permission-denied","CASHIER_REJECT_PERMISSION_REQUIRED");
  if(allowedTenant!==tenantId&&!publicReceiverMatches(order,store))
   fail("failed-precondition","CASHIER_REJECT_PILOT_DISABLED");
  if(previous){
   if(approve){
    if(previous.tenantId!==tenantId||previous.orderId!==orderId||previous.status!=="approve"||order?.paymentStatus!=="paid"||order.cashierManualBankReceiptAttested!==true)
     fail("failed-precondition","CASHIER_APPROVE_CONFLICT");
    return {id:orderId,paymentStatus:"paid",bankReceiptConfirmed:true,alreadyApproved:true};
   }
   if(previous.tenantId!==tenantId||previous.orderId!==orderId||previous.status!=="reject"||
      order?.status!=="cancelled"||order.paymentStatus!=="pending_verification"||
      order.financialReviewRequired!==true||order.cancellationSource!=="cashier")
    fail("failed-precondition","CASHIER_REJECT_CONFLICT");
   return {id:orderId,status:"cancelled",paymentStatus:"pending_verification",financialReviewRequired:true,alreadyRejected:true};
  }
  if(!eligible(order,tenantId,orderId)||provider.exists||
    initial?.paymentSlipPath!==order.paymentSlipPath||!SHA.test(hash||""))
   fail("failed-precondition","CASHIER_REJECT_NOT_ELIGIBLE");
  const [claim,merchantClaim,financeClaim]=await Promise.all([
   tx.get(db.collection("paymentCompanionSlipHashes").doc(hash)),
   tx.get(db.collection("merchantSlipImageClaims").doc(hash)),
   tx.get(db.collection("financeSlipClaims").doc("file_"+hash))
  ]);
  if(merchantClaim.exists||financeClaim.exists)fail("failed-precondition","CASHIER_REJECT_ORIGINAL_ALREADY_CLAIMED");
  checkEvidence(audit,claim.data(),tenantId,orderId,order.paymentSlipPath,hash);
  const now=new Date().toISOString();
  if(approve){
   const receiverMatches=publicReceiverMatches(order,store)|| (allowedTenant===tenantId&&receiverRevision(store)===order.paymentQrReceiverRevision);
   if(!receiverMatches)fail("failed-precondition","CASHIER_APPROVE_RECEIVER_CHANGED");
   const bankManualReview={status:"approve",reviewedBy:uid,reviewedAtUTC:now,reason,bankReceiptConfirmed:true,slipSHA256:hash,source:"cashier_signed_manual_bank_review"};
   deliveryReceipt.append(tx,tenant,{tenantId,orderId,order,rail:"cashier_late_qr",actorUid:uid,auditId:decision.id,decidedAt:now});
   tx.create(decision,{tenantId,orderId,status:"approve",reviewedByUid:uid,reviewedByRole:profile.role,reviewedAtUTC:now,reason,slipSha256:hash,amountSatang:moneyCents(order.totalAmount),source:"cashier_signed_manual_bank_review",bankReceiptConfirmed:true,paymentVerified:false,refundRecorded:false,kitchenReleased:true});
   tx.update(ref,{paymentStatus:"paid",slipCheckStatus:"manual_approved",paymentReviewRequired:false,cashierManualBankReceiptAttested:true,bankManualReview,paidAt:FieldValue.serverTimestamp(),paymentReceivedAt:FieldValue.serverTimestamp(),kitchenReleasedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
   return {id:orderId,paymentStatus:"paid",bankReceiptConfirmed:true,alreadyApproved:false};
  }
  tx.create(decision,{tenantId,orderId,status:"reject",reviewedByUid:uid,reviewedByRole:profile.role,
    reviewedAtUTC:now,reason,slipSha256:hash,amountSatang:moneyCents(order.totalAmount),
    source:"cashier_signed_manual_bank_review",bankReceiptConfirmed:false,paymentVerified:false,
    refundRecorded:false,kitchenReleased:false,financialReviewRequired:true});
  tx.update(ref,{status:"cancelled",cancellationSource:"cashier",cancelledAt:now,
    bankReviewCancelledAtUTC:now,financialReviewRequired:true,
    paymentReviewRequired:false,slipCheckStatus:"cashier_rejected",updatedAt:FieldValue.serverTimestamp()});
  return {id:orderId,status:"cancelled",paymentStatus:"pending_verification",financialReviewRequired:true,alreadyRejected:false};
 });
}
const reject=(db,request,options)=>decide(db,request,options,false);
const approve=(db,request,options)=>decide(db,request,options,true);
exports.approveCashierLateSlip=onCall({region:"asia-southeast1",timeoutSeconds:45},request=>approve(getFirestore(),request));
exports.rejectCashierLateSlip=onCall({region:"asia-southeast1",timeoutSeconds:45},
 request=>reject(getFirestore(),request));
exports.__test={input,approvalInput,publicReceiverMatches,eligible,checkEvidence,reject,approve};
