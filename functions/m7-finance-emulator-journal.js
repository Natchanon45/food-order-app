"use strict";
// Emulator-only transactional acceptance adapter. Never imported by bootstrap.
// Synthetic fixtures cannot authorize an operational invoice, bank claim or hold.
const {createHash}=require("node:crypto");
const credit=require("./m7-operational-credit-policy");
const {calculate,holdWindow}=require("./m7-billing-candidates");
const VERSION="m7-emulator-journal-v1";
const hash=(...p)=>createHash("sha256").update(JSON.stringify(p)).digest("hex");
const check=(v,c)=>{if(!v)throw Error("M7_EMULATOR_"+c);};
function guard(db){
 check(process.env.FIRESTORE_EMULATOR_HOST==="127.0.0.1:8187"&&
 db.projectId==="demo-penguin-m7-journal","ISOLATION_REQUIRED");
}
function validateState(s,tenantId){
 check(s?.version===VERSION&&s.tenantId===tenantId&&s.synthetic===true&&
 Number.isSafeInteger(s.sequence)&&s.sequence>=0&&Array.isArray(s.invoices)&&s.invoices.length<=180&&
 Array.isArray(s.events)&&s.events.length<=1000&&s.sequence===s.events.length,"JOURNAL_SHAPE");
 check(s.balanceCents===credit.balance({tenantId,events:s.events}),"BALANCE_DRIFT");
 const seen=new Set();
 for(const i of s.invoices){
  check(i.tenantId===tenantId&&!seen.has(i.candidateKey)&&i.immutableDigest===hash(i.draft),"INVOICE_INTEGRITY");
  seen.add(i.candidateKey);
  check(i.candidateKey===i.draft.candidateKey&&i.grossCents===i.draft.grossCents&&i.kind===i.draft.kind&&
  i.cycleStart===i.draft.cycleStartDate,"INVOICE_SOURCE");
  credit.invoiceResidual({kind:i.kind,grossCents:i.grossCents,appliedCreditCents:i.appliedCreditCents,
   verifiedBankPaidCents:i.syntheticBankCents,status:i.status});
  const offset=s.events.find(e=>e.reference===i.candidateKey&&[credit.DAILY,credit.MONTH].includes(e.kind));
  check((offset?.amountCents||0)===i.appliedCreditCents,"OFFSET_DRIFT");
  check(i.status!=="waived"||i.kind==="monthly"&&i.conversionDigest,"WAIVER_PROOF");
 }
 for(const e of s.events)check(seen.has(e.reference),"ORPHAN_EVENT");
 return s;
}
const ledger=s=>({tenantId:s.tenantId,events:s.events});
function sync(s,l){s.events=l.events;s.sequence=l.events.length;s.balanceCents=credit.balance(l);}
function result(s,extra={}){return {...extra,balanceCents:s.balanceCents,sequence:s.sequence,synthetic:true,
 operationalPosting:false,sourceCertified:false,canChangeAccess:false};}
async function transaction(db,tenantId,mutate){
 guard(db);credit.tenant(tenantId);check(tenantId.startsWith("fixture-"),"FIXTURE_SCOPE");
 const ref=db.collection("m7EmulatorOnlyJournals").doc(tenantId);
 return db.runTransaction(async tx=>{
  const snap=await tx.get(ref);
  const state=snap.exists?validateState(snap.data(),tenantId):{version:VERSION,tenantId,synthetic:true,
   invoices:[],events:[],sequence:0,balanceCents:0};
  const before=JSON.stringify(state),out=await mutate(state,tx);
  validateState(state,tenantId);
  if(JSON.stringify(state)!==before)tx.set(ref,state);
  return result(state,out);
 });
}
function getInvoice(s,key){const i=s.invoices.find(v=>v.candidateKey===key);check(i,"INVOICE_MISSING");return i;}
function issue(db,source,key){
 const computed=calculate(source),draft=computed.candidates.find(c=>c.candidateKey===key);
 check(draft,"CANDIDATE_MISSING");
 return transaction(db,source.tenantId,s=>{
  const old=s.invoices.find(i=>i.candidateKey===key);
  const immutableDigest=hash(draft);
  if(old){check(old.immutableDigest===immutableDigest,"CORRECTION_REQUIRED");return {created:false,invoice:old};}
  const i={tenantId:s.tenantId,candidateKey:key,immutableDigest,draft,kind:draft.kind,cycleStart:draft.cycleStartDate,
   grossCents:draft.grossCents,appliedCreditCents:0,syntheticBankCents:0,status:"issued"};
  if(i.kind!=="yearly"){
   const offset=credit.applyOffset(ledger(s),{tenantId:s.tenantId,kind:i.kind==="monthly"?"monthly_renewal":"delivery_daily",
    targetInvoiceKey:key,cycleStart:i.cycleStart,grossChargeCents:i.grossCents,invoiceCertified:true,invoiceIssued:true});
   sync(s,offset.ledger);i.appliedCreditCents=offset.appliedCents;if(offset.fullyCoveredByCredit)i.status="settled_credit";
  }
  s.invoices.push(i);return {created:true,invoice:i};
 });
}
// Exclusively synthetic receipt, global claim prevents reuse across fixtures.
function settleFixture(db,tenantId,key,receiptId,amountCents){
 check(/^fixture-receipt-[a-z0-9-]{1,100}$/.test(receiptId||""),"SYNTHETIC_RECEIPT_REQUIRED");
 credit.cents(amountCents);
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),claimRef=db.collection("m7EmulatorOnlyReceiptClaims").doc(hash(receiptId));
  const claim=await tx.get(claimRef);
  if(claim.exists){check(claim.data().tenantId===tenantId&&claim.data().key===key&&claim.data().amountCents===amountCents&&
   i.syntheticBankCents===amountCents,"RECEIPT_REUSED");return {created:false,invoice:i};}
  check(i.status==="issued"&&amountCents===i.grossCents-i.appliedCreditCents,"WRONG_RESIDUAL");
  i.syntheticBankCents=amountCents;i.status="paid";
  tx.create(claimRef,{tenantId,key,amountCents,synthetic:true});return {created:true,invoice:i};
 });
}
// Threshold proof uses only CLOSED source days, same frozen terms and cycle.
function reclassify(db,source,key){
 const computed=calculate({...source,dailyGoods:source.dailyGoods.filter(x=>x.date<source.asOf)});
 return transaction(db,source.tenantId,s=>{
  const i=getInvoice(s,key);
  check(i.kind==="monthly"&&source.plan==="monthly"&&i.cycleStart===computed.deliveryCycleStart&&
   i.draft.priceDigest===source.priceDigest&&i.grossCents===source.monthlyCents&&computed.thresholdExceeded,"CONVERSION_SOURCE");
  const conversionDigest=hash(source.tenantId,key,source.priceDigest,source.thresholdCents,
   computed.cycleGoodsCents,source.dailyGoods.filter(x=>x.date<source.asOf&&x.date>=i.cycleStart).sort((a,b)=>a.date.localeCompare(b.date)));
  if(i.status==="waived"){check(i.conversionDigest===conversionDigest,"CONVERSION_CORRECTION_REQUIRED");return {created:false,invoice:i};}
  check(["paid","settled_credit"].includes(i.status)&&i.grossCents===i.appliedCreditCents+i.syntheticBankCents,"NOT_SETTLED");
  const next=credit.reclassifyMonthly(ledger(s),{tenantId:s.tenantId,cycleStart:i.cycleStart,paidMonthlyInvoiceKey:key,
   monthlyGrossCents:i.grossCents,paidByBankCents:i.syntheticBankCents,cycleDeliveryGoodsCents:computed.cycleGoodsCents,
   thresholdCents:source.thresholdCents,monthlyInvoiceFullyPaid:true,bankPaymentVerified:i.syntheticBankCents>0,approvedPriceSnapshot:true});
  sync(s,next);i.status="waived";i.conversionDigest=conversionDigest;return {created:true,invoice:i};
 });
}
async function inspect(db,tenantId,now){
 guard(db);credit.tenant(tenantId);check(tenantId.startsWith("fixture-"),"FIXTURE_SCOPE");
 const snap=await db.collection("m7EmulatorOnlyJournals").doc(tenantId).get();
 check(snap.exists,"JOURNAL_MISSING");
 const s=validateState(snap.data(),tenantId);
 const holds=s.invoices.filter(i=>i.status==="issued"&&i.draft.policySuspendFrom&&holdWindow(i.draft.policySuspendFrom,now))
  .map(i=>({key:i.candidateKey,residualCents:i.grossCents-i.appliedCreditCents,advisoryOnly:true}));
 return result(s,{invoices:s.invoices,holds});
}
module.exports={issue,settleFixture,reclassify,inspect};
