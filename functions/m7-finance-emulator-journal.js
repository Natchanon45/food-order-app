"use strict";
// Emulator-only transactional acceptance adapter. Never imported by bootstrap.
// Synthetic fixtures cannot authorize an operational invoice, bank claim or hold.
const {createHash}=require("node:crypto");
const credit=require("./m7-operational-credit-policy");
const {calculate,holdWindow}=require("./m7-billing-candidates");
const {evaluateSlipVerification}=require("./hybrid-billing-payment-policy");
const {allowManualReview}=require("./finance-manual-review-policy");
const {claimRefs,legacyClaimRefs,checkClaimsInTransaction}=require("./finance-slip-claims");
const {FieldValue}=require("firebase-admin/firestore");
const {validDateKey}=require("./billing-anniversary");
const SHA=/^[a-f0-9]{64}$/;
const VERSION="m7-emulator-journal-v1";
const store=require("./m7-normalized-journal-store");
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
  check(i.tenantId===tenantId&&!seen.has(i.candidateKey)&&i.immutableDigest===store.digest([i.draft,i.beneficiaryDigest||null]),"INVOICE_INTEGRITY");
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
 const ref=db.collection("m7EmulatorNormalizedJournals").doc(tenantId);
 return db.runTransaction(async tx=>{
  const loaded=await store.load(tx,ref,tenantId,VERSION);
  validateState(loaded.state,tenantId);
  const state=structuredClone(loaded.state);
  const out=await mutate(state,tx);
  validateState(state,tenantId);
  store.persist(tx,ref,loaded,state);
  return result(state,out);
 });
}
function getInvoice(s,key){const i=s.invoices.find(v=>v.candidateKey===key);check(i,"INVOICE_MISSING");return i;}
function issue(db,source,key){
 const computed=calculate(source),draft=computed.candidates.find(c=>c.candidateKey===key);
 check(draft,"CANDIDATE_MISSING");
 return transaction(db,source.tenantId,s=>{
  const old=s.invoices.find(i=>i.candidateKey===key);
  const beneficiaryDigest=source.fixtureBeneficiaryDigest||null;
  check(beneficiaryDigest===null||SHA.test(beneficiaryDigest),"BENEFICIARY");
  const immutableDigest=store.digest([draft,beneficiaryDigest]);
  if(old){check(old.immutableDigest===immutableDigest,"CORRECTION_REQUIRED");return {created:false,invoice:old};}
  const i={tenantId:s.tenantId,candidateKey:key,immutableDigest,beneficiaryDigest,draft,kind:draft.kind,cycleStart:draft.cycleStartDate,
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
// Provider-first payment attempt with immutable net quote, shared file and
// bank aliases, independent review and an atomic settlement event.
// This entrypoint is emulator-only, not a trusted live provider adapter.
function prepareFixtureProof(db,tenantId,key,{attemptId,ownerUid,sha256,beneficiaryDigest,invoiceDigest,netCents}){
 check(/^fixture-attempt-[a-z0-9-]{1,100}$/.test(attemptId||"")&&
 /^fixture-owner-[a-z0-9-]{1,100}$/.test(ownerUid||"")&&SHA.test(sha256||""),"ATTEMPT_INPUT");
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorOnlyAttempts").doc(attemptId);
  const [old]=await Promise.all([tx.get(ref)]);
  const quote={tenantId,key,attemptId,ownerUid,sha256,beneficiaryDigest,invoiceDigest,netCents};
  const digest=hash(quote);
  if(old.exists){check(old.data().quoteDigest===digest,"ATTEMPT_CONFLICT");return {created:false,attemptStatus:old.data().status};}
  check(i.status==="issued"&&SHA.test(i.beneficiaryDigest||"")&&i.beneficiaryDigest===beneficiaryDigest&&
   i.immutableDigest===invoiceDigest&&i.grossCents-i.appliedCreditCents===netCents&&netCents>0,"QUOTE_STALE");
  const refs=claimRefs(db,{sha256});
  await checkClaimsInTransaction(tx,[...refs,...legacyClaimRefs(db,{sha256})]);
  for(const r of refs)tx.create(r,{tenantId,channel:"m7_fixture",recordId:attemptId,synthetic:true,createdAt:FieldValue.serverTimestamp()});
  tx.create(ref,{...quote,quoteDigest:digest,status:"pending_provider",synthetic:true});
  i.status="pending_review";i.pendingAttemptId=attemptId;
  return {created:true,attemptStatus:"pending_provider"};
 });
}
function recordFixtureProvider(db,tenantId,key,attemptId,verification){
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorOnlyAttempts").doc(attemptId),snap=await tx.get(ref),a=snap.data();
  check(a?.tenantId===tenantId&&a.key===key&&a.synthetic===true&&a.status==="pending_provider"&&
   i.pendingAttemptId===attemptId&&i.immutableDigest===a.invoiceDigest,"ATTEMPT_STALE");
  let verdict=null;
  try{verdict=evaluateSlipVerification(verification,a.netCents/100,{requireVerifiedReceiver:true});}catch{}
  const matched=verdict?.bankVerified===true&&verification.provider==="slip2go"&&verification.code==="200200";
  const outage=allowManualReview({provider:verification?.provider,status:verification?.status,proof:verification});
  const status=matched?"provider_matched":outage?"pending_manual_review":"rejected";
  if(matched){
   // File claim already exists for this attempt; only claim new bank aliases.
   const evidence={referenceId:verdict.referenceId,transRef:verdict.transRef};
   const refs=claimRefs(db,{sha256:a.sha256,...evidence}).filter(r=>r.id.startsWith("bank_"));
   await checkClaimsInTransaction(tx,[...refs,...legacyClaimRefs(db,evidence)]);
   for(const r of refs)tx.create(r,{tenantId,channel:"m7_fixture",recordId:attemptId,synthetic:true,createdAt:FieldValue.serverTimestamp()});
   tx.update(ref,{status,bankClaimIds:refs.map(r=>r.id),providerProofDigest:hash(verdict)});
  }else tx.update(ref,{status,providerProofDigest:hash(verification?.provider||"",verification?.status||"",verification?.reason||"",verification?.code||"")});
  i.status=status==="rejected"?"issued":status==="pending_manual_review"?"pending_manual_review":"pending_review";
  if(status==="rejected")delete i.pendingAttemptId;
  return {attemptStatus:status};
 });
}
function reviewFixtureProof(db,tenantId,key,attemptId,{reviewerUid,action,note,bankReference}){
 check(/^fixture-superadmin-[a-z0-9-]{1,100}$/.test(reviewerUid||"")&&["approve","reject"].includes(action)&&
 typeof note==="string"&&note.trim().length>=20&&note.length<=600,"REVIEW_INPUT");
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorOnlyAttempts").doc(attemptId),a=(await tx.get(ref)).data();
  check(a?.tenantId===tenantId&&a.key===key&&a.synthetic===true&&a.ownerUid!==reviewerUid&&
   i.immutableDigest===a.invoiceDigest,"REVIEW_SCOPE");
  const decisionDigest=hash(reviewerUid,action,note,bankReference||null);
  if(["approved","review_rejected"].includes(a.status)){
   check(a.decisionDigest===decisionDigest,"REVIEW_CONFLICT");return {created:false,attemptStatus:a.status};
  }
  check(["provider_matched","pending_manual_review"].includes(a.status)&&i.pendingAttemptId===attemptId&&
   i.grossCents-i.appliedCreditCents===a.netCents&&i.syntheticBankCents===0,"REVIEW_STALE");
  const fileClaim=(await tx.get(db.collection("financeSlipClaims").doc("file_"+a.sha256))).data();
  check(fileClaim?.tenantId===tenantId&&fileClaim.recordId===attemptId&&fileClaim.channel==="m7_fixture","FILE_CLAIM_DRIFT");
  if(action==="approve"){
   if(a.status==="pending_manual_review"){
    // A fixture bank reference is required; phone notices or OCR are not
    // a substitute. Production must fetch an independent bank confirmation.
    check(/^fixture-bank-[a-z0-9-]{1,100}$/.test(bankReference||""),"BANK_REFERENCE_REQUIRED");
    const evidence={transRef:bankReference};
    const refs=claimRefs(db,{sha256:a.sha256,...evidence}).filter(r=>r.id.startsWith("bank_"));
    await checkClaimsInTransaction(tx,[...refs,...legacyClaimRefs(db,evidence)]);
    for(const r of refs)tx.create(r,{tenantId,channel:"m7_fixture",recordId:attemptId,synthetic:true,createdAt:FieldValue.serverTimestamp()});
   }else{
    check(!bankReference&&Array.isArray(a.bankClaimIds)&&a.bankClaimIds.length>0,"BANK_CLAIMS_REQUIRED");
    for(const id of a.bankClaimIds){
     const c=(await tx.get(db.collection("financeSlipClaims").doc(id))).data();
     check(c?.tenantId===tenantId&&c.recordId===attemptId&&c.channel==="m7_fixture","BANK_CLAIM_DRIFT");
    }
   }
   i.syntheticBankCents=a.netCents;i.status="paid";
  }else i.status="issued";
  delete i.pendingAttemptId;
  const status=action==="approve"?"approved":"review_rejected";
  tx.create(db.collection("m7EmulatorOnlyReviewEvents").doc(attemptId),{
   tenantId,key,attemptId,invoiceDigest:a.invoiceDigest,decisionDigest,reviewerUid,
   action,syntheticBankCents:action==="approve"?a.netCents:0,synthetic:true,createdAt:FieldValue.serverTimestamp()
  });
  tx.update(ref,{status,decisionDigest,reviewerUid,reviewedAt:FieldValue.serverTimestamp()});
  return {created:true,attemptStatus:status};
 });
}
// Source-style independent hold projection; explicit fixture cutoff for every
// invoice, preserve an already-open hold during pending review.
function projectFixtureHolds(invoices,approvals,previous,now,separateHold){
 check(Array.isArray(approvals)&&approvals.length===invoices.length&&typeof separateHold==="boolean","HOLD_COVERAGE");
 const seen=new Set(),holds=[];
 for(const i of invoices){
  const matches=approvals.filter(a=>a.key===i.candidateKey);
  check(matches.length===1&&!seen.has(i.candidateKey),"HOLD_COVERAGE");seen.add(i.candidateKey);
  const a=matches[0],cutoff=validDateKey(a.cutoff);
  check(a.synthetic===true&&a.invoiceDigest===i.immutableDigest&&cutoff>=i.draft.policyDueDate&&
   (!i.draft.policySuspendFrom||cutoff===i.draft.policySuspendFrom),"HOLD_APPROVAL");
  const prior=previous.find(h=>h.key===i.candidateKey);
  const due=i.grossCents-i.appliedCreditCents-i.syntheticBankCents;
  let status;
  if(i.status==="paid"||i.status==="settled_credit"){check(due===0,"HOLD_RESIDUAL");status="resolved";}
  else if(i.status==="waived"){check(i.conversionDigest,"HOLD_WAIVER");status="waived";}
  else if(["pending_review","pending_manual_review"].includes(i.status))status=prior?.status==="open"?"open":"disputed";
  else if(["issued","rejected"].includes(i.status))status="open";
  else throw Error("M7_EMULATOR_HOLD_STATE");
  holds.push({key:i.candidateKey,status,residualCents:due,matured:status==="open"&&holdWindow(cutoff,now)});
 }
 return {holds,separateHold,allFinancialHoldsResolved:holds.every(h=>["resolved","waived"].includes(h.status)),
  wouldBlock:separateHold||holds.some(h=>h.matured||h.status==="disputed"),canChangeAccess:false};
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
 const root=db.collection("m7EmulatorNormalizedJournals").doc(tenantId);
 const s=await db.runTransaction(async tx=>{
  const loaded=await store.load(tx,root,tenantId,VERSION);
  check(loaded.head,"JOURNAL_MISSING");
  return validateState(loaded.state,tenantId);
 },{readOnly:true});
 const holds=s.invoices.filter(i=>i.status==="issued"&&i.draft.policySuspendFrom&&holdWindow(i.draft.policySuspendFrom,now))
  .map(i=>({key:i.candidateKey,residualCents:i.grossCents-i.appliedCreditCents,advisoryOnly:true}));
 return result(s,{invoices:s.invoices,holds});
}
module.exports={issue,settleFixture,reclassify,inspect,prepareFixtureProof,recordFixtureProvider,reviewFixtureProof,projectFixtureHolds};
