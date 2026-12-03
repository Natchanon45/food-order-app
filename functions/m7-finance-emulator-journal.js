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
function issueCandidate(s,source,key){
 const computed=calculate(source),draft=computed.candidates.find(c=>c.candidateKey===key);
 check(draft,"CANDIDATE_MISSING");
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
}
function issue(db,source,key){
 return transaction(db,source.tenantId,s=>issueCandidate(s,source,key));
}
// All adopted terms, sales evidence and journal rows read in the SAME
// Firestore transaction; caller supplies only tenant, candidate and clock.
function issueFromFixtureAdoption(db,tenantId,key,now){
 return transaction(db,tenantId,async(s,tx)=>{
  const source=await require("./m7-native-adoption-emulator").sourceInTransaction(tx,db,tenantId,now);
  return issueCandidate(s,source,key);
 });
}
// Rehearse one daily issuance pass from the frozen agreement and private
// sales evidence in the same transaction. Never change an issued amount.
function issueFixtureDailyCycle(db,tenantId,now,actor){
 return transaction(db,tenantId,async(s,tx)=>{
  const source=await require("./m7-native-adoption-emulator").sourceInTransaction(tx,db,tenantId,now);
  await require("./m7-native-daily-cycle-emulator").checkCutover(tx,db,tenantId,actor,source.asOf);
  const computed=calculate(source);
  const daily=computed.candidates.filter(c=>c.kind==="delivery_daily");
  check(daily.length<=35,"DAILY_CANDIDATE_LIMIT");
  const candidates=new Map(computed.candidates.map(c=>[c.candidateKey,c]));
  const corrections=[];
  for(const i of s.invoices){
   const draft=candidates.get(i.candidateKey);
   if(i.kind==="delivery_daily"&&(!draft||store.digest([draft,source.fixtureBeneficiaryDigest])!==i.immutableDigest))
    corrections.push(i.candidateKey);
   if(i.kind!=="delivery_daily"&&draft&&store.digest([draft,source.fixtureBeneficiaryDigest])!==i.immutableDigest)
    corrections.push(i.candidateKey);
  }
  // A changed or removed closed-day candidate must never silently disappear
  // or generate new debt from a disputed source.
  if(corrections.length)return {created:0,alreadyIssued:0,correctionRequired:corrections.length,blocked:true};
  const unsupportedAnnual=computed.candidates.some(d=>d.kind==="yearly"&&d.cycleStartDate!==computed.firstPaidDay);
  if(unsupportedAnnual)return {created:0,alreadyIssued:0,correctionRequired:0,blocked:true,annualReview:true};
  // Convert settled monthly prepayment before issuing Delivery invoices.
  // Only current and immediately previous cycle, as in Go Source.
  const {cycleForDate}=require("./billing-anniversary");
  const current=cycleForDate(source.anchor,source.asOf);
  const prevDay=new Date(Date.parse(current.startDate+"T00:00:00Z")-86400000).toISOString().slice(0,10);
  const allowed=new Set([current.startDate]);
  if(prevDay>=source.anchor)allowed.add(cycleForDate(source.anchor,prevDay).startDate);
  const conversions=[];
  for(const i of s.invoices.filter(i=>i.kind==="monthly"&&allowed.has(i.cycleStart)).sort((a,b)=>a.cycleStart.localeCompare(b.cycleStart))){
   const rows=source.dailyGoods.filter(d=>d.date>=i.cycleStart&&d.date<=i.draft.cycleEndDate&&d.date<source.asOf).sort((a,b)=>a.date.localeCompare(b.date));
   let total=0;const prefix=[];
   for(const d of rows){total+=d.goodsCents;check(Number.isSafeInteger(total),"SALES_OVERFLOW");prefix.push(d);if(total>source.thresholdCents)break;}
   if(total<=source.thresholdCents)continue;
   if(i.status==="waived")continue;
   if(!["paid","settled_credit"].includes(i.status))return {created:0,alreadyIssued:0,correctionRequired:0,blocked:true,monthlyReview:true};
   check(i.draft.priceDigest===source.priceDigest&&i.grossCents===source.monthlyCents,"CONVERSION_SOURCE");
   conversions.push({i,total,prefix});
  }
  for(const {i,total,prefix} of conversions){
   const next=credit.reclassifyMonthly(ledger(s),{tenantId:s.tenantId,cycleStart:i.cycleStart,paidMonthlyInvoiceKey:i.candidateKey,
    monthlyGrossCents:i.grossCents,paidByBankCents:i.syntheticBankCents,cycleDeliveryGoodsCents:total,
    thresholdCents:source.thresholdCents,monthlyInvoiceFullyPaid:true,bankPaymentVerified:i.syntheticBankCents>0,approvedPriceSnapshot:true});
   sync(s,next);i.status="waived";
   i.conversionDigest=store.digest(["daily-cycle-closed-threshold-v1",source.priceDigest,i.candidateKey,source.thresholdCents,prefix]);
  }
  let created=0,alreadyIssued=0;
  for(const d of computed.candidates){
   const r=issueCandidate(s,source,d.candidateKey);
   if(r.created)created++;else alreadyIssued++;
  }
  return {created,alreadyIssued,convertedMonthly:conversions.length,correctionRequired:0,blocked:false};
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
// Native collection integration test adapter. Uses the same amount lock as
// the live Wallet matcher, but only in the isolated demo project. No QR is
// returned or money requested. LINE observation does not settle the invoice.
const nativeCollection=require("./m7-native-collection-policy");
const lineMatch=require("./platform-line-match-policy");
function reserveFixtureQr(db,tenantId,key,{referenceId,receiver,now}){
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key);
  const ref=db.collection("m7EmulatorQrRequests").doc(referenceId);
  const old=await tx.get(ref);
  if(old.exists){
   const r=old.data();
   check(r.tenantId===tenantId&&r.invoiceKey===key&&r.invoiceDigest===i.immutableDigest&&
    i.pendingAttemptId===referenceId&&r.status==="pending","QR_REQUEST_CONFLICT");
   return {created:false,request:r};
  }
  const {request,hold}=nativeCollection.qrRequest({invoice:i,referenceId,receiver,now});
  const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+request.amountSatang);
  const existing=await tx.get(holdRef);
  check(!nativeCollection.holdOccupied(existing.data(),now),"QR_AMOUNT_RESERVED");
  tx.create(ref,{...request,synthetic:true});tx.set(holdRef,{...hold,synthetic:true});
  i.status="pending_review";i.pendingAttemptId=referenceId;
  return {created:true,request};
 });
}
function observeFixtureQr(db,tenantId,key,{referenceId,receiver,current,confirmed,notice,now}){
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorQrRequests").doc(referenceId);
  const r=(await tx.get(ref)).data();
  check(r?.synthetic===true&&r.tenantId===tenantId&&r.invoiceKey===key,"QR_REQUEST_SCOPE");
  const w=lineMatch.witness(notice,current,confirmed,now);
  check(w,"QR_WITNESS");
  const root=db.collection("platformPrivateSettings").doc("connectPairingUatV1");
  const witnessRef=root.collection("noticeFingerprintsV1").doc(w.fingerprint);
  const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+r.amountSatang);
  const [prior,hold]=await Promise.all([tx.get(witnessRef),tx.get(holdRef)]);
  if(prior.exists){
   check(prior.data().referenceId===referenceId&&prior.data().invoiceKey===key&&r.status==="observed","QR_WITNESS_REUSED");
   return {created:false,observed:true,paymentVerified:false};
  }
  const match=nativeCollection.invoiceCandidate({witness:w,request:r,hold:hold.data(),invoice:i,receiver,
   confirmedReceiverRevision:current.revision,collection:{configured:true,selectedMethod:"bank_transfer"},activeRef:i.pendingAttemptId,now});
  check(match,"QR_MATCH_REJECTED");
  tx.create(witnessRef,{referenceId,tenantId,invoiceKey:key,trustLevel:w.trustLevel,synthetic:true,paymentVerified:false});
  tx.update(ref,{status:"observed",noticeFingerprint:w.fingerprint,paymentVerified:false});
  tx.update(holdRef,{status:"observed"});
  // Pending review retains the debt and does not release existing holds.
  return {created:true,observed:true,paymentVerified:false};
 });
}
function closeFixtureQr(db,tenantId,key,{referenceId,now,action}){
 check(["cancel","expire"].includes(action)&&Number.isSafeInteger(now),"QR_CLOSE_INPUT");
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorQrRequests").doc(referenceId);
  const r=(await tx.get(ref)).data();
  check(r?.synthetic===true&&r.tenantId===tenantId&&r.invoiceKey===key&&r.invoiceDigest===i.immutableDigest,"QR_REQUEST_SCOPE");
  const status=action==="cancel"?"canceled":"expired";
  if(r.status===status)return {created:false,status};
  check(r.status==="pending"&&i.status==="pending_review"&&i.pendingAttemptId===referenceId&&
   (action==="cancel"?now<r.expiresAtMs:now>=r.expiresAtMs),"QR_CLOSE_NOT_ALLOWED");
  const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+r.amountSatang),h=(await tx.get(holdRef)).data();
  // Never update a replacement reservation after this request expires.
  if(h?.referenceId===referenceId&&h.purpose===nativeCollection.QR_PURPOSE)
   tx.update(holdRef,{status,blockedUntilMs:Math.max(h.blockedUntilMs,now+nativeCollection.BUFFER)});
  tx.update(ref,{status,closedAtMs:now});i.status="issued";delete i.pendingAttemptId;
  return {created:true,status};
 });
}
function reviewFixtureQr(db,tenantId,key,{referenceId,reviewerUid,bankReference,amountSatang,beneficiaryDigest,note}){
 check(/^fixture-superadmin-[a-z0-9-]{1,100}$/.test(reviewerUid||"")&&
  /^fixture-bank-[a-z0-9-]{1,100}$/.test(bankReference||"")&&typeof note==="string"&&note.trim().length>=20&&note.length<=600,"QR_REVIEW_INPUT");
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorQrRequests").doc(referenceId);
  const r=(await tx.get(ref)).data();
  check(r?.synthetic===true&&r.tenantId===tenantId&&r.invoiceKey===key&&r.invoiceDigest===i.immutableDigest&&
   r.amountSatang===amountSatang&&r.beneficiaryDigest===beneficiaryDigest&&i.beneficiaryDigest===beneficiaryDigest,"QR_REVIEW_SCOPE");
  const proofDigest=store.digest([referenceId,reviewerUid,bankReference,amountSatang,beneficiaryDigest,note]);
  const auditRef=db.collection("m7EmulatorQrReviewEvents").doc(referenceId),audit=await tx.get(auditRef);
  if(audit.exists){
   check(audit.data().proofDigest===proofDigest&&r.status==="approved"&&i.status==="paid"&&i.syntheticBankCents===amountSatang,"QR_REVIEW_CONFLICT");
   return {created:false,invoice:i};
  }
  check(r.status==="observed"&&i.status==="pending_review"&&i.pendingAttemptId===referenceId&&
   i.grossCents-i.appliedCreditCents===amountSatang&&i.syntheticBankCents===0&&SHA.test(r.noticeFingerprint||""),"QR_REVIEW_STALE");
  const root=db.collection("platformPrivateSettings").doc("connectPairingUatV1");
  const witness=(await tx.get(root.collection("noticeFingerprintsV1").doc(r.noticeFingerprint))).data();
  check(witness?.referenceId===referenceId&&witness.tenantId===tenantId&&witness.invoiceKey===key&&witness.paymentVerified===false,"QR_WITNESS_DRIFT");
  const evidence={transRef:bankReference};
  const refs=require("./finance-slip-claims").bankReferenceClaimIds(evidence).map(id=>db.collection("financeSlipClaims").doc(id));
  await checkClaimsInTransaction(tx,[...refs,...legacyClaimRefs(db,evidence)]);
  const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+amountSatang),h=(await tx.get(holdRef)).data();
  for(const claim of refs)tx.create(claim,{tenantId,channel:"m7_fixture",recordId:referenceId,synthetic:true,createdAt:FieldValue.serverTimestamp()});
  if(h?.referenceId===referenceId&&h.purpose===nativeCollection.QR_PURPOSE)tx.update(holdRef,{status:"approved"});
  tx.create(auditRef,{tenantId,key,referenceId,proofDigest,reviewerUid,synthetic:true,createdAt:FieldValue.serverTimestamp()});
  tx.update(ref,{status:"approved",proofDigest});
  i.status="paid";i.syntheticBankCents=amountSatang;delete i.pendingAttemptId;
  return {created:true,invoice:i};
 });
}
function reserveFixtureStripe(db,tenantId,key,{attemptId,accountId,sessionId}){
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),q=nativeCollection.quote(i);
  check(i.status==="issued"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attemptId||"")&&
   /^acct_[A-Za-z0-9]{12,80}$/.test(accountId||"")&&/^cs_live_[A-Za-z0-9]{8,240}$/.test(sessionId||""),"STRIPE_RESERVATION");
  const ref=db.collection("m7EmulatorStripeAttempts").doc(attemptId);
  check(!(await tx.get(ref)).exists,"STRIPE_ATTEMPT_REUSED");
  const row={...q,id:attemptId,accountId,sessionId,purpose:nativeCollection.PURPOSE,mode:"live",status:"checkout_ready",synthetic:true};
  tx.create(ref,row);i.status="pending_review";i.pendingAttemptId=attemptId;
  return {attempt:row};
 });
}
function settleFixtureStripe(db,tenantId,key,{attemptId,account,session,intent}){
 return transaction(db,tenantId,async(s,tx)=>{
  const i=getInvoice(s,key),ref=db.collection("m7EmulatorStripeAttempts").doc(attemptId);
  const a=(await tx.get(ref)).data();
  check(a?.synthetic===true&&a.tenantId===tenantId&&a.invoiceKey===key&&/^pi_[A-Za-z0-9]{8,240}$/.test(intent?.id||""),"STRIPE_SCOPE");
  // Same claim document read by the current live Wallet writer. Demo only.
  const claimRef=db.collection("stripeWalletLiveIntentClaims").doc(intent.id),claim=await tx.get(claimRef);
  if(a.status==="verified"){
   check(claim.data()?.purpose===nativeCollection.PURPOSE&&claim.data().referenceId===attemptId&&
    claim.data().tenantId===tenantId&&claim.data().invoiceKey===key&&i.status==="paid"&&
    i.syntheticBankCents===a.amountSatang&&a.intentId===intent.id,"STRIPE_REPLAY_CONFLICT");
   return {created:false,invoice:i};
  }
  check(!claim.exists&&nativeCollection.stripePayment({invoice:i,attempt:a,session,intent,account}),"STRIPE_PROOF_REJECTED");
  tx.create(claimRef,{purpose:nativeCollection.PURPOSE,referenceId:attemptId,tenantId,invoiceKey:key,amountSatang:a.amountSatang,synthetic:true});
  tx.update(ref,{status:"verified",intentId:intent.id});
  i.syntheticBankCents=a.amountSatang;i.status="paid";delete i.pendingAttemptId;
  return {created:true,invoice:i};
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
async function readFixtureState(tx,db,tenantId,{allowEmpty=false}={}){
 guard(db);credit.tenant(tenantId);check(tenantId.startsWith("fixture-"),"FIXTURE_SCOPE");
 const root=db.collection("m7EmulatorNormalizedJournals").doc(tenantId);
 const loaded=await store.load(tx,root,tenantId,VERSION);
 check(loaded.head||allowEmpty,"JOURNAL_MISSING");
 return validateState(loaded.state,tenantId);
}
async function inspect(db,tenantId,now){
 const s=await db.runTransaction(tx=>readFixtureState(tx,db,tenantId),{readOnly:true}); const holds=s.invoices.filter(i=>i.status==="issued"&&i.draft.policySuspendFrom&&holdWindow(i.draft.policySuspendFrom,now))
  .map(i=>({key:i.candidateKey,residualCents:i.grossCents-i.appliedCreditCents,advisoryOnly:true}));
 return result(s,{invoices:s.invoices,holds});
}
module.exports={readFixtureState,issue,issueFromFixtureAdoption,issueFixtureDailyCycle,settleFixture,reclassify,inspect,prepareFixtureProof,recordFixtureProvider,reviewFixtureProof,projectFixtureHolds,reserveFixtureQr,observeFixtureQr,closeFixtureQr,reviewFixtureQr,reserveFixtureStripe,settleFixtureStripe};
