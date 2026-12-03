import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {inspect,payeeSnapshot}=require("./m7-native-adoption-preflight")._privateForTests;
const {offers}=require("./m7-membership-acceptance")._privateForTests;
const receiverPolicy=require("./platform-connect-receiver-policy");
const now=new Date("2026-12-03T03:00:00+07:00");
const pricing={monthlyPrice:590,deliveryThreshold:10000,deliveryShareRate:5,annualMonths:12,discountType:"amount",discountValue:1180,vatMode:"none",vatRate:0};
const receiver={revision:1,receiver:{accountType:"01004",accountNumber:"1234567890",accountNameTH:"Fixture only",promptPayType:"phone",promptPayId:"0812345678"}};
test("canonical receiver requires selected bank rail and current binding; no credential needed",()=>{
 const snap={data:()=>receiver,updateTime:{seconds:1,nanoseconds:0}},binding=receiverPolicy.receiver(snap,"platform");
 const pairing={receiverBinding:{revision:binding.revision,confirmed:true},devices:[{enabled:true,connectedMs:now.getTime()-1,expiresMs:now.getTime()+1000}]};
 const choice={configured:true,selectedMethod:"bank_transfer"};
 const p=payeeSnapshot(choice,snap,pairing,now.getTime());assert.equal(p.bankCollectionReady,true);
 assert.equal(p.bankSettlementVerified,false);assert.match(p.beneficiaryDigest,/^[a-f0-9]{64}$/);
 assert.equal(payeeSnapshot(choice,snap,pairing,now.getTime()+2000).bankCollectionReady,false);
 assert.equal(payeeSnapshot({...choice,selectedMethod:"stripe"},snap,pairing,now.getTime()).bankCollectionReady,false);
 const changed={...snap,data:()=>({...receiver,revision:2}),updateTime:{seconds:2,nanoseconds:0}};
 assert.equal(payeeSnapshot(choice,changed,pairing,now.getTime()).accountConfirmed,false);
 assert.notEqual(payeeSnapshot(choice,changed,pairing,now.getTime()).beneficiaryDigest,p.beneficiaryDigest);
});
test("actual Firestore preflight: current consent, historical pricing, paid order errors and independent holds",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"preflight-"+randomUUID());const db=getFirestore(app);
 try{
  const n=randomUUID(),tenantId="fixture-"+n,uid="admin-"+n,owner="owner-"+n,root=db.collection("tenants").doc(tenantId);
  const consent=db.collection("m7MembershipConsent").doc(tenantId),price=db.collection("platformSettings").doc("subscriptionPricing"),priv=db.collection("platformPrivateSettings");
  const offer=offers(tenantId,pricing,"2026-12-03")[0];
  await Promise.all([root.set({active:true,ownerUid:owner,subscriptionStatus:"active"}),
   db.collection("users").doc(uid).set({active:true,role:"super_admin"}),
   db.collection("users").doc(owner).set({active:true,role:"owner",tenantId}),
   price.set(pricing),priv.doc("receiptReceiver").set(receiver),priv.doc("paymentCollection").set({configured:true,selectedMethod:"bank_transfer"}),
   consent.set({latestRequestId:"fixture-request"}),consent.collection("requests").doc("fixture-request").set({...offer,requestId:"fixture-request",ownerUid:owner,status:"pending"}),
   root.collection("orders").doc("bad").set({orderType:"delivery",paymentStatus:"paid",status:"completed",totalAmount:100})]);
  const snap=await priv.doc("receiptReceiver").get();
  await priv.doc("connectPairingUatV1").set({receiverBinding:{revision:receiverPolicy.receiver(snap,"platform").revision,confirmed:true},devices:[]});
  const input={db,auth:{uid},data:{tenantId},now};
  await assert.rejects(inspect({...input,auth:{uid:owner}}),e=>e.code==="permission-denied");
  await assert.rejects(inspect({...input,auth:null}),e=>e.code==="unauthenticated");
  const before=(await root.get()).updateTime;
  const r=await inspect(input);
  assert.equal(r.pricingAvailable,true);assert.equal(r.checks.pendingConsent,true);assert.equal(r.checks.currentOffer,true);
  assert.equal(r.receiver.configured,true);assert.equal(r.receiver.accountConfirmed,true);assert.equal(r.receiver.bankCollectionReady,false);
  assert.equal(r.approvalPrerequisites.realApprovalAllowed,false);assert.ok(r.approvalPrerequisites.blockers.includes("SALES_REVIEW"));assert.ok(r.approvalPrerequisites.blockers.includes("COLLECTION_NOT_READY"));assert.ok(!r.approvalPrerequisites.blockers.includes("OFFER_CHANGED"));assert.equal(r.sales.invalidPaidRows,1);assert.equal(r.salesProvenance.paidRows,1);assert.equal(r.salesProvenance.invalid,1);assert.equal(r.sourceCertified,false);assert.equal(r.writesPerformed,false);
  assert.equal((await root.get()).updateTime.isEqual(before),true);
  assert.ok(!JSON.stringify(r).includes(receiver.receiver.accountNumber));assert.ok(!JSON.stringify(r).includes("beneficiaryDigest"));
  await price.update({monthlyPrice:600});await root.update({revenueShareSuspended:true});
  await root.collection("hybridBillingInvoices").doc("legacy").set({status:"issued"});
  const changed=await inspect(input);assert.ok(changed.approvalPrerequisites.blockers.includes("OFFER_CHANGED"));assert.ok(changed.approvalPrerequisites.blockers.includes("LEGACY_OBLIGATIONS"));assert.equal(changed.checks.currentOffer,false);assert.equal(changed.checks.separateHold,true);assert.equal(changed.checks.legacyObligationReviewRequired,true);
 }finally{await deleteApp(app);}
});
