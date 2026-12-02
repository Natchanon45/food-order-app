import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createHash,randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {claimRefs,legacyClaimRefs,checkClaimsInTransaction,createClaimsInTransaction}=require("./finance-slip-claims");
const {reserveMatchedDeliveryProof}=require("./merchant-delivery-finance-claims");
const {reserveMerchantBillCheck}=require("./merchant-slip-quota");
const hash=v=>createHash("sha256").update(v).digest("hex");
test("shared and historical aliases are checked in real Firestore transactions",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"claims-"+randomUUID());
 const db=getFirestore(app);
 try{
 const nonce=randomUUID(),tenantId="fixture-claim-"+nonce,orderId="order-"+nonce;
 const proofRef=db.collection("tenants").doc(tenantId).collection("deliverySlipChecks").doc(orderId);
 const evidence={sha256:hash(nonce),referenceId:"provider-"+nonce,transRef:"bank-"+nonce};
 const proofData={tenantId,orderId,status:"matched",transRef:evidence.transRef,amountCents:59000,slipPath:"fixture-path",itemsSignature:hash("items")};
 const delivery=(e=evidence,p=proofData)=>reserveMatchedDeliveryProof({db,tenantId,orderId,proofRef,proofData:p,...e});
 const finance=(e,channel,recordId)=>db.runTransaction(async tx=>{
  const refs=claimRefs(db,e);
  await checkClaimsInTransaction(tx,[...refs,...legacyClaimRefs(db,e)]);
  createClaimsInTransaction(tx,refs,{channel,tenantId:"fixture-other",recordId},FieldValue.serverTimestamp());
  tx.create(db.collection("m7EmulatorClaimFixtures").doc(recordId),{synthetic:true});
  return true;
 });
 assert.equal(await delivery(),true);
 assert.equal(await delivery(),true);
 assert.equal(await delivery({...evidence,referenceId:"different-alias"}),false);
 assert.equal(await delivery(evidence,{...proofData,amountCents:1}),false);
 for(const channel of ["wallet_topup","revenue_share","hybrid"]){
  await assert.rejects(finance({...evidence,sha256:hash(channel+nonce),referenceId:evidence.transRef,transRef:""},channel,channel+nonce),/ALREADY_CLAIMED/);
  await assert.rejects(finance({sha256:evidence.sha256},channel,"file-"+channel+nonce),/ALREADY_CLAIMED/);
 }
 const oldRef="legacy-"+nonce;
 await db.collection("platformSlipUsedReferences").doc(hash(oldRef)).create({tenantId:"old-shop",orderId:"old-order"});
 await assert.rejects(finance({sha256:hash(oldRef),referenceId:oldRef},"hybrid","old-"+nonce),/ALREADY_CLAIMED/);
 const oldImage=hash("old-image-"+nonce);
 await db.collection("merchantSlipImageClaims").doc(oldImage).create({tenantId:"old-shop",orderId:"old-order"});
 await assert.rejects(finance({sha256:oldImage},"wallet_topup","image-"+nonce),/ALREADY_CLAIMED/);
 const oldWallet="wallet-old-"+nonce;
 await db.collection("lalamoveWalletTopupDedupe").doc("trans_"+hash(oldWallet)).create({tenantId:"old-shop"});
 await assert.rejects(finance({sha256:hash(oldWallet),referenceId:oldWallet},"revenue_share","wallet-"+nonce),/ALREADY_CLAIMED/);
 const reserved={sha256:hash("finance-"+nonce),referenceId:"finance-"+nonce};
 await finance(reserved,"wallet_topup","first-"+nonce);
 const quotaInput={db,tenantRef:db.collection("tenants").doc(tenantId),tenant:{billingCycleAnchorAt:new Date("2026-10-18T00:00:00+07:00")},
  orderId:"quota-"+nonce,slipSha256:reserved.sha256,orderFingerprint:hash("fingerprint"),goodsCents:0,freeBills:100,thresholdCents:1000000,now:new Date("2026-11-20T12:00:00+07:00")};
 await assert.rejects(reserveMerchantBillCheck(quotaInput),/IMAGE_ALREADY_USED/);
 const race={sha256:hash("race-"+nonce),referenceId:"race-ref-"+nonce,transRef:"race-bank-"+nonce};
 const order2="race-"+nonce,proof2=db.collection("tenants").doc(tenantId).collection("deliverySlipChecks").doc(order2);
 const raceProof={...proofData,orderId:order2,transRef:race.transRef};
 const results=await Promise.allSettled([
  finance(race,"hybrid","race-"+nonce),
  reserveMatchedDeliveryProof({db,tenantId,orderId:order2,proofRef:proof2,proofData:raceProof,...race}),
 ]);
 assert.equal(results.filter(x=>x.status==="fulfilled"&&x.value===true).length,1);
 const claims=await Promise.all(claimRefs(db,race).map(r=>r.get()));
 assert.ok(claims.every(x=>x.exists));
 assert.equal(new Set(claims.map(x=>x.data().channel)).size,1);
 const financeRecord=await db.collection("m7EmulatorClaimFixtures").doc("race-"+nonce).get();
 assert.notEqual(financeRecord.exists,(await proof2.get()).exists);
 }finally{await deleteApp(app);}
});
