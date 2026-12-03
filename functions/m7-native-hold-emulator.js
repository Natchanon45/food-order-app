"use strict";
// Private demo-only adapter. No real tenant/slug mutation, scheduler export,
// or production signing key. All financial inputs come from the journal.
const {FieldValue}=require("firebase-admin/firestore");
const {digest}=require("./m7-normalized-journal-store");
const {readFixtureState}=require("./m7-finance-emulator-journal");
const {approve,verify,project}=require("./m7-native-hold-contract");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const check=(v,c)=>{if(!v)throw Error("M7_HOLD_FIXTURE_"+c);};
function guard(db,tenantId){
 check(process.env.FIRESTORE_EMULATOR_HOST==="127.0.0.1:8187"&&db.projectId==="demo-penguin-m7-journal"&&
 ID.test(tenantId||"")&&tenantId.startsWith("fixture-"),"ISOLATION");
}
const rootFor=(db,id)=>db.collection("m7EmulatorHoldPolicies").doc(id);
async function approveDeadline({db,tenantId,auth,invoiceKey,cutoff,key,now=new Date(),scheduled=false}){
 guard(db,tenantId);check(ID.test(auth?.uid||"")&&SHA.test(invoiceKey||""),"INPUT");
 return db.runTransaction(async tx=>{
  const root=rootFor(db,tenantId),ref=root.collection("approvals").doc(invoiceKey);
  const [actor,tenant,s,prior]=await Promise.all([tx.get(db.collection("users").doc(auth.uid)),
   tx.get(db.collection("tenants").doc(tenantId)),readFixtureState(tx,db,tenantId),tx.get(ref)]);
  if(scheduled)await require("./m7-native-daily-cycle-emulator").checkCutover(tx,db,tenantId,auth.uid,require("./billing-anniversary").bangkokDateKey(now));
  const u=actor.data(),t=tenant.data();
  check(t?.fixture===true&&u?.active===true&&u.role==="super_admin"&&
   (u.emailVerificationRequired!==true||auth.token?.email_verified===true),"REVIEWER");
  const invoice=s.invoices.find(i=>i.candidateKey===invoiceKey);check(invoice,"INVOICE_MISSING");
  if(prior.exists){
   const a=prior.data().approval;verify(invoice,a,key);
   check(a.cutoff===cutoff&&a.actor===auth.uid,"APPROVAL_CONFLICT");return {created:false,approval:a};
  }
  const a=approve({invoice,cutoff,actor:auth.uid,now,key});
  tx.create(ref,{approval:a,synthetic:true,createdAt:FieldValue.serverTimestamp()});
  return {created:true,approval:a};
 });
}
async function reconcile({db,tenantId,key,now=new Date(),scheduledActor=null}){
 guard(db,tenantId);
 return db.runTransaction(async tx=>{
  const root=rootFor(db,tenantId);
  const [s,t,a,p]=await Promise.all([readFixtureState(tx,db,tenantId,{allowEmpty:true}),tx.get(db.collection("tenants").doc(tenantId)),
   tx.get(root.collection("approvals").limit(181)),tx.get(root.collection("holds").limit(181))]);
  if(scheduledActor)await require("./m7-native-daily-cycle-emulator").checkCutover(tx,db,tenantId,scheduledActor,require("./billing-anniversary").bangkokDateKey(now));
  const tenant=t.data();check(tenant?.fixture===true&&a.size<=180&&p.size<=180,"SCOPE");
  const invoices=new Map(s.invoices.map(i=>[i.candidateKey,i]));
  const approvals=new Map(a.docs.map(d=>[d.id,d.data()])),prior=new Map(p.docs.map(d=>[d.id,d.data()]));
  for(const [id,v] of approvals)check(invoices.has(id)&&v.synthetic===true,"ORPHAN_APPROVAL");
  for(const [id,v] of prior)check(approvals.has(id)&&v.synthetic===true&&v.rowDigest===digest(v.row)&&Number.isSafeInteger(v.revision)&&v.revision>0,"PRIOR_INTEGRITY");
  const results=[],missing=[],updates=[];
  for(const i of s.invoices){
   const a=approvals.get(i.candidateKey);
   if(!a){missing.push(i.candidateKey);continue;}
   const old=prior.get(i.candidateKey),r=project({invoice:i,approval:a.approval,prior:old?.row,now,key});
   results.push(r);
   const rowDigest=digest(r.row);
   if(rowDigest!==old?.rowDigest){
    const revision=(old?.revision||0)+1,ev={tenantId,invoiceKey:i.candidateKey,revision,previousDigest:old?.rowDigest||null,rowDigest,approvalSignature:a.approval.signature};
    updates.push({id:i.candidateKey,record:{row:r.row,rowDigest,revision,synthetic:true},event:{...ev,eventDigest:digest(ev),synthetic:true}});
   }
  }
  // Separate access restrictions are never removed by settling an M7 hold.
  const separateHold=tenant.active!==true||tenant.revenueShareSuspended===true||tenant.hybridBillingSuspended===true||
   tenant.operationalSuspended===true||tenant.membershipSuspended===true||tenant.suspended===true||
   ["expired","suspended","past_due","cancelled"].includes(String(tenant.subscriptionStatus||"").toLowerCase())||
   !!String(tenant.suspensionReason||"").trim();
  for(const u of updates){
   const ref=root.collection("holds").doc(u.id);
   tx.set(ref,u.record);
   tx.create(ref.collection("events").doc(String(u.record.revision).padStart(12,"0")),{...u.event,createdAt:FieldValue.serverTimestamp()});
  }
  const mature=results.filter(r=>r.matured).length,disputed=results.filter(r=>r.disputed).length;
  return {synthetic:true,sourceCertified:false,canChangeAccess:false,missingApprovals:missing.length,
   matured:mature,disputed,separateHold,changed:updates.length,holds:results.map(r=>r.row),
   wouldBlock:separateHold||mature>0||disputed>0||missing.length>0,
   allFinancialHoldsResolved:missing.length===0&&results.every(r=>["resolved","waived"].includes(r.row.state))};
 });
}
module.exports={approveDeadline,reconcile};
