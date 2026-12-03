"use strict";
// Isolated orchestration rehearsal. Never exported by Functions bootstrap,
// never writes live access, never invokes payment providers.
const {FieldValue}=require("firebase-admin/firestore");
const {bangkokDateKey}=require("./billing-anniversary");
const {holdWindow}=require("./m7-billing-candidates");
const journal=require("./m7-finance-emulator-journal");
const holds=require("./m7-native-hold-emulator");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const check=(ok,code)=>{if(!ok)throw Error("M7_DAILY_"+code);};
function phase(now){
 check(now instanceof Date&&Number.isFinite(now.getTime()),"CLOCK");
 const day=bangkokDateKey(now);
 return {day,phase:holdWindow(day,now)?"closed_with_hold_window":"closed_before_hold"};
}
async function run({db,tenantId,actor,key,now=new Date()}){
 check(db.projectId==="demo-penguin-m7-journal"&&process.env.FIRESTORE_EMULATOR_HOST==="127.0.0.1:8187"&&
 ID.test(tenantId||"")&&tenantId.startsWith("fixture-")&&ID.test(actor||"")&&Buffer.isBuffer(key)&&key.length===32,"ISOLATION");
 const clock=phase(now),root=db.collection("m7EmulatorDailyRuns").doc(tenantId);
 // Require explicit fixture-only scheduler ownership. A consent or adopted
 // terms alone cannot authorize an overlapping legacy/M7 billing engine.
 const cutover=await db.runTransaction(tx=>checkCutover(tx,db,tenantId,actor,clock.day),{readOnly:true});
 const result={...clock,created:0,alreadyIssued:0,holdsApproved:0,convertedMonthly:0,correctionRequired:0,
  blockers:[],synthetic:true,canIssueRealInvoice:false,canChangeAccess:false};
 try{
  const issued=await journal.issueFixtureDailyCycle(db,tenantId,now,actor);
  Object.assign(result,{created:issued.created,alreadyIssued:issued.alreadyIssued,correctionRequired:issued.correctionRequired,convertedMonthly:issued.convertedMonthly||0});
  if(issued.blocked)result.blockers.push(issued.annualReview?"ANNUAL_RENEWAL_REVIEW":issued.monthlyReview?"UNPAID_MONTHLY_WAIVER_REVIEW":"ISSUED_CANDIDATE_CHANGED");
 }catch(e){result.blockers.push("ISSUANCE_REVIEW");}
 // Do not derive new deadlines from an unresolved sales/source pass.
 if(clock.phase==="closed_with_hold_window"&&!result.blockers.length){
  const s=await db.runTransaction(tx=>journal.readFixtureState(tx,db,tenantId,{allowEmpty:true}),{readOnly:true});
  const existing=await rootForApprovals(db,tenantId).get();
  const approved=new Set(existing.docs.map(d=>d.id));
  const pending=s.invoices.filter(i=>["issued","rejected","pending_review","pending_manual_review"].includes(i.status)&&
   i.grossCents>i.appliedCreditCents+i.syntheticBankCents&&i.draft.policyDueDate<=clock.day&&!approved.has(i.candidateKey));
  if(pending.length>100)result.blockers.push("HOLD_CANDIDATE_LIMIT");
  else for(const i of pending){
   const cutoff=i.draft.policySuspendFrom||clock.day;
   if(!holdWindow(cutoff,now))continue;
   try{
    const a=await holds.approveDeadline({db,tenantId,auth:{uid:actor},invoiceKey:i.candidateKey,cutoff,key,now,scheduled:true});
    if(a.created)result.holdsApproved++;
   }catch{result.blockers.push("HOLD_REVIEW");}
  }
  try{
   const h=await holds.reconcile({db,tenantId,key,now,scheduledActor:actor});
   result.matured=h.matured;result.disputed=h.disputed;result.missingApprovals=h.missingApprovals;
   result.wouldBlock=h.wouldBlock||result.blockers.length>0;
  }catch{result.blockers.push("HOLD_RECONCILIATION_REVIEW");}
 }
 // Only a run receipt, never an authority to skip retries or change access.
 // Same date/phase can be retried after interruption or new evidence.
 await root.collection("receipts").add({...result,contractDigest:cutover.contractDigest,recordedAt:FieldValue.serverTimestamp()});
 return result;
}
async function checkCutover(tx,db,tenantId,actor,day){
 const [u,t,a,c]=await Promise.all([
  tx.get(db.collection("users").doc(actor)),tx.get(db.collection("tenants").doc(tenantId)),
  tx.get(db.collection("m7EmulatorNativeAdoptions").doc(tenantId)),tx.get(db.collection("m7EmulatorDailyRuns").doc(tenantId))]);
 const r=c.data(),ad=a.data()?.record;
 check(u.data()?.active===true&&u.data()?.role==="super_admin"&&u.data()?.emailVerificationRequired!==true,"ACTOR");
 check(t.data()?.fixture===true&&a.data()?.synthetic===true&&r?.synthetic===true&&
  r.engine==="native_m7_fixture"&&r.legacySchedulerExcluded===true&&r.adoptionId===ad?.adoptionId&&
  r.contractDigest===ad?.contractDigest&&r.effectiveOn===ad?.effectiveOn&&r.effectiveOn<=day,"CUTOVER");
 return r;
}
function rootForApprovals(db,id){return db.collection("m7EmulatorHoldPolicies").doc(id).collection("approvals");}
module.exports={phase,run,checkCutover};
