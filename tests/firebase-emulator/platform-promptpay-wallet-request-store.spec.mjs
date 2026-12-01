import test,{after} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const project="demo-penguin-hybrid";
if(process.env.GCLOUD_PROJECT!==project||!/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST||""))
 throw Error("LOCAL_DEMO_FIRESTORE_REQUIRED");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const store=require("./platform-promptpay-wallet-request-store.js");
const app=initializeApp({projectId:project}),db=getFirestore(app);
after(async()=>{await db.terminate();await deleteApp(app);});
test("Firestore emulator persists one request under concurrent retries; no real wallet mutation",async()=>{
 const tenantId="qa-"+randomUUID(),uid="qa-"+randomUUID(),other="qa-"+randomUUID();
 const tenant=db.collection("tenants").doc(tenantId);
 const balance=tenant.collection("settings").doc("lalamoveWallet");
 const auth={uid};
 const batch=db.batch();
 batch.set(db.collection("users").doc(uid),{active:true,role:"owner",tenantId});
 batch.set(db.collection("users").doc(other),{active:true,role:"owner",tenantId:"qa-other"});
 batch.set(tenant,{active:true});
 batch.set(db.collection("tenants").doc("qa-other"),{active:true});
 batch.set(tenant.collection("settings").doc("lalamove"),{accountMode:"fod_central",fodCentralApproved:true});
 batch.set(balance,{balance:250,currency:"THB"});
 batch.set(db.collection("platformPrivateSettings").doc("receiptReceiver"),{revision:1,receiver:{
  accountType:"01014",accountNameTH:"fixture only",accountNumber:"0000000000",promptPayType:"phone",promptPayId:"0000000000"}});
 await batch.commit();
 const input={referenceId:randomUUID(),amount:"100.00"},now=Date.now();
 const ready=async()=>({method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:true});
 await assert.rejects(store.createWalletRequest(db,auth,input,undefined,now),/AUTHORIZED_RECEIPT_CHANNEL_REQUIRED/);
 const results=await Promise.all([0,1,2].map(()=>store.createWalletRequest(db,auth,input,ready,now)));
 assert.equal(results.filter(r=>r.created).length,1);
 assert.equal((await tenant.collection("platformPromptPayWalletRequestsV1").get()).size,1);
 assert.equal((await store.readWalletRequest(db,auth,now)).amountSatang,10000);
 assert.equal(await store.readWalletRequest(db,{uid:other},now),null);
 await assert.rejects(store.cancelWalletRequest(db,{uid:other},{referenceId:input.referenceId},now),/CANCEL_NOT_ALLOWED/);
 assert.equal((await store.cancelWalletRequest(db,auth,{referenceId:input.referenceId},now+1000)).status,"canceled");
 assert.deepEqual((await balance.get()).data(),{balance:250,currency:"THB"});
 assert.equal((await tenant.collection("lalamoveWalletTransactions").get()).size,0);
});

test("two eligible shops competing for the same amount create only one global reservation",async()=>{
 const shops=[0,1].map(()=>({tenantId:"qa-"+randomUUID(),uid:"qa-"+randomUUID(),referenceId:randomUUID()}));
 const batch=db.batch();
 for(const shop of shops){
  const tenant=db.collection("tenants").doc(shop.tenantId);
  batch.set(db.collection("users").doc(shop.uid),{active:true,role:"owner",tenantId:shop.tenantId});
  batch.set(tenant,{active:true});
  batch.set(tenant.collection("settings").doc("lalamove"),{accountMode:"fod_central",fodCentralApproved:true});
  batch.set(tenant.collection("settings").doc("lalamoveWallet"),{balance:250,currency:"THB"});
 }
 batch.set(db.collection("platformPrivateSettings").doc("receiptReceiver"),{revision:1,receiver:{
  accountType:"01014",accountNameTH:"fixture only",accountNumber:"0000000000",promptPayType:"phone",promptPayId:"0000000000"}});
 await batch.commit();
 const ready=async()=>({method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:true});
 const now=Date.now();
 const results=await Promise.allSettled(shops.map(shop=>store.createWalletRequest(db,{uid:shop.uid},{referenceId:shop.referenceId,amount:"120.00"},ready,now)));
 assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
 assert.match(results.find(r=>r.status==="rejected").reason.message,/TOPUP_AMOUNT_RESERVED/);
 const winner=shops[results.findIndex(r=>r.status==="fulfilled")];
 const loser=shops[results.findIndex(r=>r.status==="rejected")];
 const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-12000");
 const hold=(await holdRef.get()).data();
 assert.equal(hold.tenantId,winner.tenantId);
 assert.equal(hold.referenceId,winner.referenceId);
 assert.equal(await store.readWalletRequest(db,{uid:loser.uid},now),null);
 await store.cancelWalletRequest(db,{uid:winner.uid},{referenceId:winner.referenceId},now+1000);
 await assert.rejects(store.createWalletRequest(db,{uid:loser.uid},{referenceId:loser.referenceId,amount:"120.00"},ready,hold.blockedUntilMs-1),/TOPUP_AMOUNT_RESERVED/);
 const next=await store.createWalletRequest(db,{uid:loser.uid},{referenceId:loser.referenceId,amount:"120.00"},ready,hold.blockedUntilMs);
 assert.equal(next.created,true);
 assert.equal((await holdRef.get()).data().tenantId,loser.tenantId);
 for(const shop of shops){
  const tenant=db.collection("tenants").doc(shop.tenantId);
  assert.equal((await tenant.collection("settings").doc("lalamoveWallet").get()).data().balance,250);
  assert.equal((await tenant.collection("lalamoveWalletTransactions").get()).size,0);
 }
});
