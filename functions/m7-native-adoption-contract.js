"use strict";
// Source-style frozen adoption contract. A new agreement is not historic
// signup or bank proof. No live approval/financial writer is exported.
const {digest}=require("./m7-normalized-journal-store");
const {validDateKey}=require("./billing-anniversary");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const VERSION="penguin-m7-native-adoption-v1";
const check=(v,c)=>{if(!v)throw Error("M7_ADOPTION_"+c);};
const cents=(n,zero=false)=>{
 check(typeof n==="number"&&Number.isFinite(n)&&Number.isSafeInteger(Math.round(n*100))&&
 Math.abs(n*100-Math.round(n*100))<0.00001&&(zero?n>=0:n>0),"PRICE_INVALID");
 return Math.round(n*100);
};
const same=(a,b)=>{try{return digest(a)===digest(b);}catch{return false;}};
function eligibility({tenant,owner,request,offer,preflight,reviewerUid,now}){
 const blockers=[];
 if(tenant?.active!==true||tenant.onboardingRequired===true)blockers.push("TENANT_INACTIVE");
 if(!owner||owner.active!==true||owner.role!=="owner"||owner.tenantId!==request?.tenantId||
    tenant?.ownerUid!==request?.ownerUid)blockers.push("OWNER_REVOKED");
 if(!request||request.status!=="pending"||!ID.test(request.requestId||"")||request.ownerUid===reviewerUid)
  blockers.push("CONSENT_INVALID");
 if(!offer||!request||offer.offerDigest!==request.offerDigest||
    offer.tenantId!==request.tenantId||offer.planCode!==request.planCode||
    !same(offer.price,request.price)||request.trialMonths!==1||request.noRetroactiveBilling!==true||
    request.termsOnly!==true||request.activationRequiresSeparateReview!==true)
  blockers.push("OFFER_CHANGED");
 if(preflight?.checks?.legacyObligationReviewRequired!==false)blockers.push("LEGACY_OBLIGATIONS");
 if(preflight?.checks?.separateHold!==false||tenant?.operationalSuspended===true||tenant?.membershipSuspended===true||
    tenant?.suspended===true||tenant?.status==="suspended"||
    !["active","trialing","grace",""].includes(String(tenant?.subscriptionStatus||"").toLowerCase()))blockers.push("INDEPENDENT_HOLD");
 for(const k of ["subscriptionExpiresAt","trialEndsAt"]){
  if(tenant?.[k]!=null&&tenant[k]!==""){
   const v=tenant[k],ms=v?.toMillis?.()??(v instanceof Date?v.getTime():typeof v==="string"?Date.parse(v):NaN);
   if(!Number.isFinite(ms)||ms<=now.getTime())blockers.push("LEGACY_EXPIRY_REVIEW");
  }
 }
 if(preflight?.historyTruncated!==false||preflight?.salesProvenance?.historyTruncated!==false||
    !preflight?.sales||preflight.sales.invalidPaidRows>0||
    ["invalid","unattributed","financialReview","legacyProviderRecorded"].some(k=>preflight?.salesProvenance?.[k]!==0))blockers.push("SALES_REVIEW");
 if(preflight?.receiptEvidence===null||preflight?.receiptEvidence?.historyTruncated===true||
    ["invalid","reviewRequired","missingOrder","orderChanged"].some(k=>(preflight?.receiptEvidence?.[k]||0)>0))
  blockers.push("RECEIPT_REVIEW");
 // Bank pairing is only transport readiness, not settlement authority.
 if(preflight?.receiver?.bankCollectionReady!==true)blockers.push("COLLECTION_NOT_READY");
 if(tenant?.m7PolicyAdoptionEffectiveOn||tenant?.m7AdoptionId)blockers.push("ALREADY_ADOPTED");
 return [...new Set(blockers)];
}
function freeze({tenantId,request,offer,reviewerUid,note,effectiveOn,adoptionId,beneficiaryDigest}){
 validDateKey(effectiveOn);
 check(ID.test(tenantId||"")&&ID.test(adoptionId||"")&&ID.test(reviewerUid||"")&&
 request?.tenantId===tenantId&&request.status==="pending"&&ID.test(request.requestId||"")&&
 ID.test(request.ownerUid||"")&&request.ownerUid!==reviewerUid&&
 request.offerDigest===offer?.offerDigest&&SHA.test(offer?.offerDigest||"")&&
 offer.tenantId===tenantId&&offer.planCode===request.planCode&&["monthly","yearly"].includes(offer.planCode)&&
 digest(request.price)===digest(offer.price)&&request.trialMonths===1&&request.noRetroactiveBilling===true&&
 typeof note==="string"&&note.trim().length>=20&&note.trim().length<=600&&SHA.test(beneficiaryDigest||""),"INVALID_APPROVAL");
 const p=offer.price;
 check(p.currency==="THB"&&p.annualMonths===12&&Number.isSafeInteger(p.monthlySlipQuota)&&p.monthlySlipQuota>=0&&
 p.deliveryShareRate>=0&&p.deliveryShareRate<=100,"PRICE_INVALID");
 const terms={monthlyCents:cents(p.monthlyPrice),annualCents:cents(p.annualPrice),thresholdCents:cents(p.deliveryThreshold),
  rateBasisPoints:cents(p.deliveryShareRate,true),monthlySlipQuota:p.monthlySlipQuota,annualMonths:12,currency:"THB"};
 const payload={version:VERSION,source:"new_owner_policy_acceptance",tenantId,adoptionId,requestId:request.requestId,
  ownerUid:request.ownerUid,reviewerUid,note:note.trim(),effectiveOn,plan:offer.planCode,offerDigest:offer.offerDigest,
  terms,beneficiaryDigest,trialMonths:1,noRetroactiveBilling:true,historicalSignupReconstructed:false};
 return {...payload,contractDigest:digest(payload)};
}
function read({record,request,tenantId,asOf}){
 validDateKey(asOf);
 check(record&&record.version===VERSION&&record.source==="new_owner_policy_acceptance"&&record.tenantId===tenantId&&
 record.effectiveOn<=asOf&&record.noRetroactiveBilling===true&&record.historicalSignupReconstructed===false&&
 record.trialMonths===1&&SHA.test(record.contractDigest||"")&&SHA.test(record.beneficiaryDigest||""),"CONTRACT_SCOPE");
 validDateKey(record.effectiveOn);
 const {contractDigest,...payload}=record;
 check(digest(payload)===contractDigest,"CONTRACT_DIGEST");
 check(request?.status==="approved"&&request.tenantId===tenantId&&request.requestId===record.requestId&&
 request.ownerUid===record.ownerUid&&request.reviewedBy===record.reviewerUid&&record.ownerUid!==record.reviewerUid&&
 request.resultingAdoptionId===record.adoptionId&&request.offerDigest===record.offerDigest&&request.planCode===record.plan&&
 request.reviewNote===record.note&&request.trialMonths===1&&request.noRetroactiveBilling===true&&
 request.termsOnly===true&&request.activationRequiresSeparateReview===true,"CONSENT_DRIFT");
 const p=request.price,t=record.terms;
 check(p?.currency==="THB"&&t.currency==="THB"&&p.annualMonths===12&&t.annualMonths===12&&
 t.monthlyCents===cents(p.monthlyPrice)&&t.annualCents===cents(p.annualPrice)&&t.thresholdCents===cents(p.deliveryThreshold)&&
 t.rateBasisPoints===cents(p.deliveryShareRate,true)&&t.monthlySlipQuota===p.monthlySlipQuota,"TERMS_DRIFT");
 return {tenantId,anchor:record.effectiveOn,plan:record.plan,priceDigest:contractDigest,
  monthlyCents:t.monthlyCents,annualCents:t.annualCents,thresholdCents:t.thresholdCents,rateBasisPoints:t.rateBasisPoints,
  beneficiaryDigest:record.beneficiaryDigest,asOf};
}
function candidateSource({record,request,tenantId,asOf,dailyGoods}){
 const s=read({record,request,tenantId,asOf});
 return {...s,dailyGoods,fixtureBeneficiaryDigest:s.beneficiaryDigest};
}
module.exports={eligibility,freeze,read,candidateSource,VERSION};
