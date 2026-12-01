"use strict";
// Rejection only: a submitted image is NOT evidence that money arrived or was
// refunded. The immutable original-upload audit/claim must bind the same order.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {getStorage}=require("firebase-admin/storage");
const {createHash}=require("node:crypto");
const {ID,SHA,configuredTenant}=require("./payment-companion-qr-policy");
const {hasCourierReservation,moneyCents}=require("./cashier-safe-order-policy");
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
async function reject(db,request,{readHash=readOriginal,allowedTenant=configuredTenant()}={}){
 if(!request.auth?.uid)fail("unauthenticated","AUTH_REQUIRED");
 const {orderId,reason}=input(request.data),uid=request.auth.uid;
 const profileRef=db.collection("users").doc(uid);
 const tenantId=actor((await profileRef.get()).data(),request);
 if(allowedTenant!==tenantId)fail("failed-precondition","CASHIER_REJECT_PILOT_DISABLED");
 const tenant=db.collection("tenants").doc(tenantId),ref=tenant.collection("orders").doc(orderId);
 const original=tenant.collection("paymentCompanionLateSlipAudit").doc(orderId);
 const decision=tenant.collection("cashierLateSlipRejectionAudit").doc(orderId);
 const initial=(await ref.get()).data(),prior=(await decision.get()).data();
 // A retry does not need to re-download a retained slip. The transaction
 // validates the prior audit and current order before returning success.
 let hash;
 if(!prior){
  if(!eligible(initial,tenantId,orderId))fail("failed-precondition","CASHIER_REJECT_NOT_ELIGIBLE");
  hash=await readHash(initial.paymentSlipPath,tenantId,orderId);
  if(!SHA.test(hash||""))fail("failed-precondition","CASHIER_REJECT_ORIGINAL_UNCONFIRMED");
 }
 return db.runTransaction(async tx=>{
  const [p,t,o,a,d,provider]=await Promise.all([
   tx.get(profileRef),tx.get(tenant),tx.get(ref),tx.get(original),tx.get(decision),
   tx.get(tenant.collection("deliverySlipChecks").doc(orderId))
  ]);
  const profile=p.data(),shop=t.data(),order=o.data(),audit=a.data(),previous=d.data();
  if(actor(profile,request)!==tenantId||shop?.active!==true||
    !["both","restaurant_cafe"].includes(shop.businessType||"both")||
    shop.operationalSuspended===true||shop.revenueShareSuspended===true||
    ["expired","suspended"].includes(shop.subscriptionStatus)||shop.status==="suspended")
   fail("permission-denied","CASHIER_REJECT_PERMISSION_REQUIRED");
  if(previous){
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
exports.rejectCashierLateSlip=onCall({region:"asia-southeast1",timeoutSeconds:45},
 request=>reject(getFirestore(),request));
exports.__test={input,eligible,checkEvidence,reject};
