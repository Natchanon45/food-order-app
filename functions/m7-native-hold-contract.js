"use strict";
// Source-aligned, signed deadline and hold projection contract.
// Signature authenticates the approval, not the underlying bank evidence.
const {createHmac,timingSafeEqual}=require("node:crypto");
const {digest}=require("./m7-normalized-journal-store");
const {validDateKey,bangkokDateKey}=require("./billing-anniversary");
const {holdWindow}=require("./m7-billing-candidates");
const SHA=/^[a-f0-9]{64}$/,ID=/^[A-Za-z0-9_-]{3,160}$/;
const check=(ok,c)=>{if(!ok)throw Error("M7_HOLD_"+c);};
const VERSION="penguin-m7-hold-v1";
function sign(payload,key){
 check(Buffer.isBuffer(key)&&key.length===32,"SIGNING_KEY");
 return createHmac("sha256",key).update(digest(payload)).digest("hex");
}
function invoiceFields(i){
 check(i&&ID.test(i.tenantId||"")&&SHA.test(i.candidateKey||"")&&SHA.test(i.immutableDigest||"")&&
 ["monthly","yearly","delivery_daily"].includes(i.kind),"INVOICE_SCOPE");
 const due=validDateKey(i.draft?.policyDueDate);
 check(validDateKey(i.cycleStart)<=due,"DUE");
 return {version:VERSION,tenantId:i.tenantId,invoiceKey:i.candidateKey,invoiceDigest:i.immutableDigest,kind:i.kind,due};
}
function approve({invoice,cutoff,actor,now,key}){
 const f=invoiceFields(invoice),day=bangkokDateKey(now);
 const max=new Date(Date.parse(day+"T00:00:00Z")+30*86400000).toISOString().slice(0,10);
 validDateKey(cutoff);
 check(ID.test(actor||"")&&cutoff>=f.due&&cutoff<=max&&
 (invoice.draft.policySuspendFrom?cutoff===invoice.draft.policySuspendFrom:cutoff>=day),"CUTOFF");
 const payload={...f,cutoff,actor};
 return {...payload,signature:sign(payload,key)};
}
function verify(invoice,a,key){
 const f=invoiceFields(invoice);
 check(a&&Object.keys(f).every(k=>a[k]===f[k])&&ID.test(a.actor||"")&&SHA.test(a.signature||""),"APPROVAL_SCOPE");
 const cutoff=validDateKey(a.cutoff);
 check(cutoff>=f.due&&(!invoice.draft.policySuspendFrom||cutoff===invoice.draft.policySuspendFrom),"APPROVAL_CUTOFF");
 const {signature,...payload}=a;
 check(timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(sign(payload,key),"hex")),"APPROVAL_SIGNATURE");
 return a;
}
function project({invoice:i,approval,prior,now,key,correctionPending=false}){
 const a=verify(i,approval,key);
 const g=i.grossCents,c=i.appliedCreditCents,b=i.syntheticBankCents;
 check([g,c,b].every(Number.isSafeInteger)&&g>0&&c>=0&&b>=0&&c+b<=g&&(i.kind!=="yearly"||c===0),"AMOUNTS");
 const residual=g-c-b;
 if(prior)check(prior.tenantId===i.tenantId&&prior.invoiceKey===i.candidateKey&&prior.invoiceDigest===i.immutableDigest&&
 prior.approvalSignature===a.signature&&prior.cutoff===a.cutoff&&prior.grossCents===g,"PRIOR_DRIFT");
 let state;
 if(correctionPending)state=prior?.state==="open"?"open":"disputed";
 else if(["issued","rejected","pending_review","pending_manual_review"].includes(i.status)){
  check(residual>0,"UNPAID_ZERO");state="open";
 }else if(["paid","settled_credit"].includes(i.status)){
  check(residual===0&&(i.status!=="settled_credit"||b===0),"PAID_RESIDUAL");state="resolved";
 }else if(i.status==="waived"){
  check(residual===0&&SHA.test(i.conversionDigest||""),"WAIVER");state="waived";
 }else throw Error("M7_HOLD_STATE");
 const row={tenantId:i.tenantId,invoiceKey:i.candidateKey,invoiceDigest:i.immutableDigest,kind:i.kind,
  approvalSignature:a.signature,cutoff:a.cutoff,grossCents:g,appliedCreditCents:c,bankCents:b,residualCents:residual,state};
 return {row,matured:state==="open"&&holdWindow(a.cutoff,now),disputed:state==="disputed"};
}
module.exports={approve,verify,project};
