"use strict";
// Consent-only stage of the LUKKAJA M7 transition. No activation authority.
// Never update tenants, invoices, balances, expiry, holds or sales.
const {createHash,randomUUID}=require("node:crypto");
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {PRICING_DOC,DEFAULT_PRICING,calculatePricing}=require("./subscription-pricing-core");
const {readThresholdHistory,thresholdForCycle}=require("./delivery-threshold-schedule");
const {bangkokDateKey}=require("./billing-anniversary");
const {schedule}=require("./m7-billing-candidates");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const HASH=/^[a-f0-9]{64}$/;
const VERSION="penguin-m7-consent-v1";
const fail=(code,message)=>{throw new HttpsError(code,message);};
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const number=(v,min,max)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max&&Math.abs(v*100-Math.round(v*100))<0.00001;
function offers(tenantId,raw,day){
 // Historical Master rows predate the quota field. The established
 // subscriptionPricing/loadPricing and Delivery quota use 100 in that
 // case. Only absent quota gets this compatibility default; never
 // replace explicit invalid values or silently invent a monetary term.
 if(raw&&typeof raw==="object"&&!Object.hasOwn(raw,"monthlySlipQuota"))
  raw={...raw,monthlySlipQuota:DEFAULT_PRICING.monthlySlipQuota};
 if(!raw||!number(raw.monthlyPrice,0.01,1000000)||!number(raw.deliveryThreshold,1,1000000000)||
 !number(raw.deliveryShareRate,0,100)||!Number.isInteger(raw.monthlySlipQuota)||raw.monthlySlipQuota<0||raw.monthlySlipQuota>1000000||
 !Number.isInteger(raw.annualMonths)||raw.annualMonths!==12||!["none","amount","percent"].includes(raw.discountType)||
 !number(raw.discountValue,0,raw.discountType==="percent"?100:raw.monthlyPrice*12)||
 !["inclusive","exclusive","none"].includes(raw.vatMode)||!number(raw.vatRate,0,30)||
 raw.vatMode==="none"&&raw.vatRate!==0)throw Error("M7_PRICING_UNAVAILABLE");
 const versions=readThresholdHistory(raw);
 const effective=thresholdForCycle(raw.deliveryThreshold,day,versions);
 const p=calculatePricing({...raw,deliveryThreshold:effective});
 return ["monthly","yearly"].map(planCode=>{
  const price={currency:"THB",monthlyPrice:p.monthly.payable,annualPrice:p.annual.payable,
   deliveryThreshold:effective,deliveryShareRate:p.config.deliveryShareRate,monthlySlipQuota:p.config.monthlySlipQuota,
   annualMonths:p.config.annualMonths,vatMode:p.config.vatMode,vatRate:p.config.vatRate};
  const terms={version:VERSION,tenantId,planCode,price,trialMonths:1,noRetroactiveBilling:true,
   termsOnly:true,activationRequiresSeparateReview:true};
  return {...terms,offerDigest:digest(terms)};
 });
}
function exact(data,keys){
 if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).length!==keys.length||
 !keys.every(k=>Object.hasOwn(data,k)))fail("invalid-argument","M7_ACCEPTANCE_INVALID_INPUT");
}
function selector(mode,data){
 const keys=mode==="own"?[]:mode==="platform"?["tenantId"]:
 mode==="submit"?["planCode","offerDigest","accepted"]:["tenantId","requestId","action","note"];
 exact(data,keys);
 if(["platform","review"].includes(mode)&&!ID.test(data.tenantId||""))fail("invalid-argument","M7_ACCEPTANCE_BAD_TENANT");
 if(mode==="submit"&&(!["monthly","yearly"].includes(data.planCode)||!HASH.test(data.offerDigest||"")||data.accepted!==true))fail("invalid-argument","M7_ACCEPTANCE_CONSENT_REQUIRED");
 if(mode==="review"&&(!ID.test(data.requestId||"")||!["approve","reject"].includes(data.action)||
 typeof data.note!=="string"||data.note.trim().length<20||data.note.trim().length>600))fail("invalid-argument","M7_ACCEPTANCE_REVIEW_NOTE_REQUIRED");
}
function view(row){
 if(!row)return null;
 const date=v=>typeof v?.toDate==="function"?v.toDate().toISOString():null;
 return {requestId:row.requestId,status:row.status,planCode:row.planCode,price:row.price,
  offerDigest:row.offerDigest,submittedAt:date(row.submittedAt),reviewedAt:date(row.reviewedAt),reviewNote:row.reviewNote||""};
}
async function operate({db,auth,data,mode,now=new Date()}){
 selector(mode,data);
 if(!ID.test(auth?.uid||""))fail("unauthenticated","M7_ACCEPTANCE_LOGIN_REQUIRED");
 const uid=auth.uid, platform=["platform","review"].includes(mode);
 return db.runTransaction(async tx=>{
  const actorRef=db.collection("users").doc(uid),actor=await tx.get(actorRef),profile=actor.data();
  if(!actor.exists||profile?.active===false||platform&&profile.role!=="super_admin"||
    !platform&&!["owner","admin"].includes(profile.role)||mode==="submit"&&profile.role!=="owner")
   fail("permission-denied","M7_ACCEPTANCE_ROLE_DENIED");
  const tenantId=platform?data.tenantId:profile.tenantId;
  if(!ID.test(tenantId||"")||tenantId==="platform-system")fail("permission-denied","M7_ACCEPTANCE_TENANT_DENIED");
  const tenantRef=db.collection("tenants").doc(tenantId);
  const stateRef=db.collection("m7MembershipConsent").doc(tenantId);
  const priceRef=db.collection(PRICING_DOC.collection).doc(PRICING_DOC.id);
  const [tenantSnap,stateSnap,priceSnap]=await Promise.all([tx.get(tenantRef),tx.get(stateRef),tx.get(priceRef)]);
  const tenant=tenantSnap.data(),state=stateSnap.data();
  if(!tenantSnap.exists||tenant.slug==="platform-system"||tenant.isSystemTenant===true)fail("permission-denied","M7_ACCEPTANCE_TENANT_DENIED");
  const latest=state?.latestRequestId?await tx.get(stateRef.collection("requests").doc(state.latestRequestId)):null;
  if(stateSnap.exists&&(!latest?.exists||latest.data().tenantId!==tenantId))fail("failed-precondition","M7_ACCEPTANCE_AUDIT_UNAVAILABLE");
  const row=latest?.data()||null;
  let current=[];
  try{if(priceSnap.exists)current=offers(tenantId,priceSnap.data(),bangkokDateKey(now));}catch{}
  const ownerEligible=profile.role==="owner"&&tenant.ownerUid===uid&&tenant.active!==false&&tenant.onboardingRequired!==true;
  const result={ok:true,tenantId,mode:"consent_only",sourceCertified:false,activationReady:false,
    membershipTransitionApplied:false,canIssueRealInvoice:false,canSettleMoney:false,
    writeEnabled:ownerEligible&&current.length===2,offers:current,latest:view(row),
    proposedSchedule:row?.status==="pending" ? schedule({anchor:bangkokDateKey(now),plan:row.planCode}) : null};
  if(mode==="own"||mode==="platform")return result;
  if(mode==="submit"){
   if(!ownerEligible)fail("permission-denied","M7_ACCEPTANCE_OWNER_REQUIRED");
   if(row?.status==="pending"){
    if(row.ownerUid===uid&&row.offerDigest===data.offerDigest)return result;
    fail("already-exists","M7_ACCEPTANCE_PENDING");
   }
   const offer=current.find(o=>o.planCode===data.planCode&&o.offerDigest===data.offerDigest);
   if(!offer)fail("failed-precondition","M7_ACCEPTANCE_PRICE_CHANGED_RECONSENT_REQUIRED");
   const requestId=randomUUID();
   const next={...offer,requestId,ownerUid:uid,status:"pending",submittedAt:FieldValue.serverTimestamp()};
   tx.create(stateRef.collection("requests").doc(requestId),next);
   tx.set(stateRef,{tenantId,latestRequestId:requestId,updatedAt:FieldValue.serverTimestamp()});
   return {...result,latest:view(next),proposedSchedule:schedule({anchor:bangkokDateKey(now),plan:next.planCode})};
  }
  if(!row||row.requestId!==data.requestId||row.status!=="pending")fail("failed-precondition","M7_ACCEPTANCE_REQUEST_STALE");
  if(row.ownerUid===uid)fail("permission-denied","M7_ACCEPTANCE_INDEPENDENT_REVIEW_REQUIRED");
  // Exact source readiness invariant. Approval remains blocked until the
  // independent Invoice, Credit and Hold activation workflow is implemented.
  if(data.action==="approve")fail("failed-precondition","M7_ACCEPTANCE_ACTIVATION_NOT_READY");
  const patch={status:"rejected",reviewedBy:uid,reviewedAt:FieldValue.serverTimestamp(),reviewNote:data.note.trim()};
  tx.update(latest.ref,patch);
  return {...result,latest:view({...row,...patch}),proposedSchedule:null};
 });
}
const opts={region:"asia-southeast1",timeoutSeconds:30,memory:"256MiB"};
exports.getOwnM7MembershipConsent=onCall(opts,r=>operate({db:getFirestore(),auth:r.auth,data:r.data,mode:"own"}));
exports.getPlatformM7MembershipConsent=onCall(opts,r=>operate({db:getFirestore(),auth:r.auth,data:r.data,mode:"platform"}));
exports.submitOwnM7MembershipConsent=onCall({...opts,cpu:"gcf_gen1",concurrency:1,maxInstances:1},()=>fail("failed-precondition","MEMBERSHIP_APPROVAL_RETIRED"));
exports.reviewPlatformM7MembershipConsent=onCall({...opts,cpu:"gcf_gen1",concurrency:1,maxInstances:1},()=>fail("failed-precondition","MEMBERSHIP_APPROVAL_RETIRED"));
exports._privateForTests={offers,operate};
