// Test-only integration harness. Never import this from functions/index.js.
import test,{after} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const project="demo-penguin-hybrid";
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8389")
 throw Error("LOCAL_DEMO_FIRESTORE_REQUIRED");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {createWalletRequest,cancelWalletRequest}=require("./platform-promptpay-wallet-request-store.js");
const {preflight}=require("./platform-promptpay-wallet-reconciliation-policy.js");
const {bankReferenceClaimIds,createClaimsInTransaction}=require("./finance-slip-claims.js");
const {makeHistory}=require("./wallet-unified-history-policy.js");
const app=initializeApp({projectId:project}),db=getFirestore(app);
after(async()=>{await db.terminate();await deleteApp(app);});
const ready=async()=>({method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:true});
async function fixture(amount){
 const tenantId="qa-"+randomUUID(),uid="qa-"+randomUUID(),id=randomUUID(),now=Date.now();
 const tenant=db.collection("tenants").doc(tenantId),wallet=tenant.collection("settings").doc("lalamoveWallet");
 const request=tenant.collection("platformPromptPayWalletRequestsV1").doc(id);
 const topup=tenant.collection("lalamoveWalletTopups").doc(id),ledger=tenant.collection("lalamoveWalletTransactions").doc(id);
 const batch=db.batch();
 batch.set(tenant,{active:true});
 batch.set(db.collection("users").doc(uid),{active:true,role:"owner",tenantId});
 batch.set(tenant.collection("settings").doc("lalamove"),{accountMode:"fod_central",fodCentralApproved:true});
 batch.set(wallet,{balance:1000,currency:"THB",fixtureOnly:true});
 batch.set(db.collection("platformPrivateSettings").doc("receiptReceiver"),{revision:1,receiver:{
  accountType:"01014",accountNameTH:"fixture only",accountNumber:"0000000000",promptPayType:"phone",promptPayId:"0000000000"}});
 await batch.commit();
 await createWalletRequest(db,{uid},{amount,referenceId:id},ready,now);
 const row=(await request.get()).data();
 const hold=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+row.amountSatang);
 return {tenantId,uid,id,now,row,wallet,request,topup,ledger,hold};
}
function fixtureEvidence(f){
 return {source:"bank_authoritative",paymentVerified:true,scope:"platform",currency:"THB",
  receiverFingerprint:f.row.receiverFingerprint,requestReferenceId:f.id,occurredAtMs:f.now+1000,
  amountSatang:f.row.amountSatang,bankReferenceId:"fixture-"+randomUUID()};
}
// The writer below is intentionally a private test harness, not application code.
// It exercises Firestore atomicity and canonical history using artificial data.
// It cannot run outside the exact demo emulator checked above.
async function simulate(f,evidence,now=f.now+2000){
 return db.runTransaction(async tx=>{
  const refs=bankReferenceClaimIds(evidence?{referenceId:evidence.bankReferenceId,transRef:evidence.bankTransactionId}:{}).map(id=>db.collection("financeSlipClaims").doc(id));
  const [r,h,w,t,l,...claims]=await Promise.all([f.request,f.hold,f.wallet,f.topup,f.ledger,...refs].map(ref=>tx.get(ref)));
  const decision=preflight({request:r.data(),hold:h.data(),wallet:w.data(),evidence,now,
   existingTopup:t.exists,existingLedger:l.exists,existingClaimIds:claims.filter(c=>c.exists).map(c=>c.id)});
  if(!decision.eligible)return decision;
  const amount=decision.amountSatang/100;
  tx.update(f.wallet,{balance:decision.balanceAfterSatang/100});
  tx.create(f.topup,{amount,currency:"THB",status:"approved",paymentChannel:"bank_transfer",
   verificationStatus:"fixture_only",walletTransactionId:f.id,fixtureOnly:true});
  tx.create(f.ledger,{type:"topup",direction:"credit",amount,currency:"THB",reference:"TOPUP:"+f.id,
   balanceBefore:decision.balanceBeforeSatang/100,balanceAfter:decision.balanceAfterSatang/100,fixtureOnly:true});
  tx.update(f.request,{status:"approved",simulationOnly:true,postedToRealWallet:false});
  createClaimsInTransaction(tx,refs,{channel:"wallet_topup",tenantId:f.tenantId,recordId:f.id},FieldValue.serverTimestamp());
  return {...decision,simulationCommitted:true,postedToRealWallet:false};
 });
}
async function unchanged(f){
 assert.equal((await f.wallet.get()).data().balance,1000);
 assert.equal((await f.topup.get()).exists,false);
 assert.equal((await f.ledger.get()).exists,false);
}
test("300 THB request to simulated ledger and history; concurrent replay credits once",async()=>{
 const f=await fixture("300.00"),e=fixtureEvidence(f);
 await unchanged(f);
 const attempts=await Promise.all([simulate(f,e),simulate(f,e),simulate(f,e)]);
 assert.equal(attempts.filter(x=>x.simulationCommitted).length,1);
 assert.equal((await f.wallet.get()).data().balance,1300);
 const t=(await f.topup.get()).data(),l=(await f.ledger.get()).data();
 assert.equal(l.balanceBefore,1000);assert.equal(l.balanceAfter,1300);
 const history=makeHistory([{id:f.id,...t}],[{id:f.id,...l}],f.tenantId);
 assert.equal(history[0].status,"approved");assert.equal(history[0].amountSatang,30000);
 // Existing production history recognizes the canonical ledger shape, but
 // this is a synthetic record in a local emulator, not a real payment.
 assert.equal(history[0].postedToRealWallet,true);
 assert.equal((await f.request.get()).data().postedToRealWallet,false);
 console.log("SIMULATION_ONLY: 1000.00 -> 1300.00 THB; 1 credit after 3 concurrent attempts");
});
test("wrong amount, absent evidence and phone observation do not credit",async()=>{
 const f=await fixture("301.00"),e=fixtureEvidence(f);
 for(const evidence of [null,{...e,amountSatang:30099},{...e,source:"line_companion",paymentVerified:false}]){
  assert.equal((await simulate(f,evidence)).eligible,false);
  await unchanged(f);
 }
});
test("canceled or expired request does not credit",async()=>{
 const a=await fixture("302.00"),b=await fixture("303.00");
 await cancelWalletRequest(db,{uid:a.uid},{referenceId:a.id},a.now+1000);
 assert.equal((await simulate(a,fixtureEvidence(a))).eligible,false);
 assert.equal((await simulate(b,fixtureEvidence(b),b.row.expiresAtMs)).eligible,false);
 await unchanged(a);await unchanged(b);
});
test("reference already claimed by revenue share cannot credit a wallet",async()=>{
 const f=await fixture("304.00"),e=fixtureEvidence(f);
 const refs=bankReferenceClaimIds({referenceId:e.bankReferenceId}).map(id=>db.collection("financeSlipClaims").doc(id));
 await db.runTransaction(async tx=>createClaimsInTransaction(tx,refs,{channel:"revenue_share",tenantId:"qa-other",recordId:"fixture-invoice"},FieldValue.serverTimestamp()));
 assert.equal((await simulate(f,e)).reason,"ALREADY_CLAIMED");
 await unchanged(f);
});
