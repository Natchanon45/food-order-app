import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {operate,offers}=require("./m7-membership-acceptance")._privateForTests;
const adoption=require("./m7-native-adoption-emulator");
const journal=require("./m7-finance-emulator-journal");
const {receiver}=require("./platform-connect-receiver-policy");
const now=new Date("2026-12-03T03:00:00+07:00");
const pricing={monthlyPrice:590,deliveryThreshold:10000,deliveryShareRate:5,annualMonths:12,discountType:"amount",discountValue:1180,vatMode:"none",vatRate:0};
const receiverData={revision:1,receiver:{accountType:"01004",accountNumber:"1234567890",accountNameTH:"Fixture only",promptPayType:"phone",promptPayId:"0812345678"}};
test("native adoption refuses non-demo database",async()=>{
 const app=initializeApp({projectId:"demo-wrong-project"},"native-adoption-guard");
 try{await assert.rejects(adoption.approve({db:getFirestore(app),tenantId:"fixture-invalid"}),/ISOLATION/);}
 finally{await deleteApp(app);}
});
test("Owner consent -> independent approval -> frozen terms -> server-read invoice candidate in one transaction",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"native-adopt-"+randomUUID()),db=getFirestore(app);
 try{
  const n=randomUUID(),tenantId="fixture-adopt-"+n,uid="admin-"+n,owner="owner-"+n,root=db.collection("tenants").doc(tenantId);
  const priv=db.collection("platformPrivateSettings"),price=db.collection("platformSettings").doc("subscriptionPricing");
  const firstActivatedAt=new Date("2026-06-21T02:00:00Z");
  await Promise.all([root.set({fixture:true,active:true,ownerUid:owner,subscriptionStatus:"active",activatedAt:firstActivatedAt}),
   db.collection("users").doc(uid).set({active:true,role:"super_admin"}),
   db.collection("users").doc(owner).set({active:true,role:"owner",tenantId}),
   price.set(pricing),priv.doc("receiptReceiver").set(receiverData),priv.doc("paymentCollection").set({configured:true,selectedMethod:"bank_transfer"})]);
  const recv=await priv.doc("receiptReceiver").get();
  const pairing={receiverBinding:{revision:receiver(recv,"platform").revision,confirmed:true},devices:[{enabled:true,connectedMs:now.getTime()-1,expiresMs:now.getTime()+60000}]};
  await priv.doc("connectPairingUatV1").set(pairing);
  const offer=offers(tenantId,pricing,"2026-12-03")[0];
  const submitted=await operate({db,auth:{uid:owner},data:{planCode:"monthly",offerDigest:offer.offerDigest,accepted:true},mode:"submit",now});
  const requestId=submitted.latest.requestId;
  const input={db,tenantId,auth:{uid},requestId,note:"Independent fixture review of accepted new policy",confirmed:true,now};
  await assert.rejects(adoption.approve({...input,auth:{uid:owner}}),/REVIEWER/);
  await assert.rejects(adoption.approve({...input,confirmed:false}),/REVIEW_INPUT/);
  await price.update({monthlyPrice:600});
  await assert.rejects(adoption.approve(input),/OFFER_CHANGED/);
  await price.set(pricing);
  await root.update({operationalSuspended:true});
  await assert.rejects(adoption.approve(input),/INDEPENDENT_HOLD/);
  await root.update({operationalSuspended:false});
  const legacy=root.collection("hybridBillingInvoices").doc("legacy-fixture");
  await legacy.set({status:"issued"});
  await assert.rejects(adoption.approve(input),/LEGACY_OBLIGATIONS/);
  await legacy.delete();
  const before=(await root.get()).updateTime;
  const results=await Promise.all([adoption.approve(input),adoption.approve(input)]);
  assert.equal(results.filter(x=>x.created).length,1);
  const record=results[0].record;
  assert.equal(record.effectiveOn,"2026-12-03");assert.equal(record.terms.monthlyCents,59000);
  assert.equal((await root.get()).updateTime.isEqual(before),true);
  assert.equal((await root.get()).data().activatedAt.toMillis(),firstActivatedAt.getTime());
  assert.equal((await adoption.preview(db,tenantId,now)).candidates.length,0);
  // New Master price is not the signed membership price.
  await price.update({monthlyPrice:700});
  const firstPaid=new Date("2027-01-03T00:00:00+07:00"),p=await adoption.preview(db,tenantId,firstPaid);
  assert.equal(p.candidates[0].grossCents,59000);
  assert.equal(p.candidates[0].businessDate,"2027-01-03");
  await assert.rejects(journal.issueFromFixtureAdoption(db,tenantId,"f".repeat(64),firstPaid),/CANDIDATE_MISSING/);
  const issued=await Promise.all([journal.issueFromFixtureAdoption(db,tenantId,p.candidates[0].candidateKey,firstPaid),journal.issueFromFixtureAdoption(db,tenantId,p.candidates[0].candidateKey,firstPaid)]);
  assert.equal(issued.filter(x=>x.created).length,1);
  assert.equal(issued[0].invoice.grossCents,59000);
  assert.equal(issued[0].sourceCertified,false);
  // Any unattributed paid row blocks candidate generation.
  const row=root.collection("orders").doc("unattributed-order");
  await row.set({tenantId,orderType:"delivery",paymentStatus:"paid",status:"paid",paidAt:firstPaid,totalAmount:15000,subtotalAmount:14900,deliveryFee:100});
  await assert.rejects(adoption.preview(db,tenantId,firstPaid),/SALES_UNRESOLVED/);
  await row.delete();
  const receiptEvidence=require("./m7-delivery-receipt-evidence");
  const original={tenantId,orderType:"delivery",paymentMethod:"cod",paymentStatus:"unpaid",totalAmount:150,subtotalAmount:120,deliveryFee:30};
  const receipt=receiptEvidence.build({tenantId,orderId:"removed-order",order:original,rail:"cashier_cash",actorUid:owner,auditId:"fixture-cash",decidedAt:firstPaid.toISOString()});
  const receiptRef=root.collection(receiptEvidence.COLLECTION).doc("removed-order");
  await receiptRef.set({...receipt,recordedAt:firstPaid});
  await assert.rejects(adoption.preview(db,tenantId,firstPaid),/RECEIPT_CORRECTION_REQUIRED/);
  await receiptRef.delete();

  const a=db.collection("m7EmulatorNativeAdoptions").doc(tenantId);
  await a.update({"record.terms.monthlyCents":1});
  await assert.rejects(adoption.preview(db,tenantId,firstPaid),/CONTRACT_DIGEST/);
 }finally{await deleteApp(app);}
});
