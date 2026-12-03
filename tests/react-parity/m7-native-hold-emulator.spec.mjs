import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {createRequire} from "node:module";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const journal=require("./m7-finance-emulator-journal");
const hold=require("./m7-native-hold-emulator");
const policy=require("./m7-native-hold-contract");
const collection=require("./m7-native-collection-policy");
const {calculate}=require("./m7-billing-candidates");
const receiver={revision:1,accountType:"01014",bankCode:"scb",accountNumber:"0000000123",accountName:"Fixture",promptPayType:"phone",promptPayId:"0000000000",promptPayReady:true};
const enabled=process.env.FIRESTORE_EMULATOR_HOST==="127.0.0.1:8187";
test("signed deadline approval, 00:20 enforcement projection and independent hold survive settlement",{skip:!enabled},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"native-hold-"+randomUUID()),db=getFirestore(app);
 try{
  const n=randomUUID(),tenantId="fixture-hold-"+n,uid="admin-"+n,owner="owner-"+n,key=randomBytes(32);
  const tenant=db.collection("tenants").doc(tenantId),root=db.collection("m7EmulatorHoldPolicies").doc(tenantId);
  await Promise.all([tenant.set({fixture:true,active:true,subscriptionStatus:"active",slug:"fixture-hold"}),
   db.collection("users").doc(uid).set({role:"super_admin",active:true}),
   db.collection("users").doc(owner).set({role:"owner",active:true,tenantId})]);
  const base={tenantId,anchor:"2026-10-18",plan:"monthly",priceDigest:"a".repeat(64),monthlyCents:59234,annualCents:590000,thresholdCents:1000000,rateBasisPoints:500,asOf:"2026-11-18",dailyGoods:[],fixtureBeneficiaryDigest:collection.receiverDigest(receiver)};
  const month=calculate(base).candidates[0],before=new Date("2026-11-18T00:19:59+07:00"),after=new Date("2026-11-18T00:20:00+07:00");
  await journal.issue(db,base,month.candidateKey);
  const original=(await tenant.get()).data();
  const run=now=>hold.reconcile({db,tenantId,key,now});
  const arg={db,tenantId,auth:{uid},invoiceKey:month.candidateKey,cutoff:"2026-11-18",key,now:before};
  assert.equal((await run(before)).missingApprovals,1);
  await assert.rejects(hold.approveDeadline({...arg,auth:{uid:owner}}),/REVIEWER/);
  await assert.rejects(hold.approveDeadline({...arg,cutoff:"2026-11-17"}),/CUTOFF/);
  await assert.rejects(hold.approveDeadline({...arg,cutoff:"2027-01-01"}),/CUTOFF/);
  const approval=await Promise.all([hold.approveDeadline(arg),hold.approveDeadline(arg)]);
  assert.equal(approval.filter(v=>v.created).length,1);
  await assert.rejects(hold.approveDeadline({...arg,cutoff:"2026-11-19"}),/APPROVAL_CONFLICT/);
  assert.equal((await run(before)).wouldBlock,false);
  assert.equal((await run(after)).matured,1);
  const qr=await journal.reserveFixtureQr(db,tenantId,month.candidateKey,{referenceId:randomUUID(),receiver,now:after.getTime()});
  assert.equal((await run(after)).matured,1);
  const req=qr.request.referenceId;
  await journal.closeFixtureQr(db,tenantId,month.candidateKey,{referenceId:req,now:after.getTime()+1,action:"cancel"});
  await journal.settleFixture(db,tenantId,month.candidateKey,"fixture-receipt-"+n,59234);
  await tenant.update({operationalSuspended:true});
  const settled=await run(after);
  assert.equal(settled.allFinancialHoldsResolved,true);assert.equal(settled.wouldBlock,true);assert.equal(settled.separateHold,true);
  assert.equal(settled.canChangeAccess,false);assert.equal((await run(after)).changed,0);
  const hr=root.collection("holds").doc(month.candidateKey);
  assert.equal((await hr.collection("events").get()).size,2);
  const ref=root.collection("approvals").doc(month.candidateKey);
  await ref.update({"approval.cutoff":"2026-11-19"});
  await assert.rejects(run(after),/APPROVAL_SIGNATURE/);
  assert.equal((await hr.get()).data().row.state,"resolved");
  assert.deepEqual((await tenant.get()).data(),{...original,operationalSuspended:true});
 }finally{await deleteApp(app);}
});
test("hold approval cannot be reused for a different invoice or signing key",()=>{
 const i={tenantId:"fixture-tenant",candidateKey:"a".repeat(64),immutableDigest:"b".repeat(64),kind:"delivery_daily",cycleStart:"2026-11-18",draft:{policyDueDate:"2026-11-19",policySuspendFrom:"2026-11-20"},grossCents:100,appliedCreditCents:0,syntheticBankCents:0,status:"pending_review"};
 const key=randomBytes(32),now=new Date("2026-11-20T00:20:00+07:00");
 const a=policy.approve({invoice:i,cutoff:"2026-11-20",actor:"fixture-reviewer",key,now});
 assert.throws(()=>policy.verify({...i,immutableDigest:"c".repeat(64)},a,key),/APPROVAL_SCOPE/);
 assert.throws(()=>policy.verify(i,a,randomBytes(32)),/APPROVAL_SIGNATURE/);
 assert.throws(()=>policy.approve({invoice:i,cutoff:"2026-11-21",actor:"fixture-reviewer",key,now}),/CUTOFF/);
 assert.equal(policy.project({invoice:i,approval:a,now,key}).matured,true);
 assert.equal(policy.project({invoice:i,approval:a,now,key,correctionPending:true}).disputed,true);
});
