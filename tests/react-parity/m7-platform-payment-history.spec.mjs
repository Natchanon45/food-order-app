import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {read,normalize,selection}=require("./m7-platform-payment-history")._privateForTests;
test("legacy recorded does not become verified, source filters reject unknown selectors",()=>{
 const row={tenantId:"fixture-a",sourceKind:"legacy_delivery_revenue_share",paymentId:"pay",status:"recorded",amountCents:12500,invoiceKind:"delivery_daily"};
 assert.equal(normalize(row).verifiedCents,null);
 assert.equal(normalize(row).status,"needs_review");
 assert.equal(normalize({...row,status:"pending"}).status,"checkout_ready");
 assert.throws(()=>selection({status:"approved"}));
 assert.throws(()=>selection({tenantId:"../other"}));
 assert.throws(()=>selection({start:"2026-12-04"}));
});
test("actual emulator read-only all-shop and type/status filters",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"history-"+randomUUID()),db=getFirestore(app);
 try{
 const n=randomUUID(),uid="admin-"+n,t="fixture-"+n,s="fixture-second-"+n,root=db.collection("tenants").doc(t),other=db.collection("tenants").doc(s),now=new Date("2026-12-04T01:00:00Z");
 await Promise.all([db.collection("users").doc(uid).set({active:true,role:"super_admin"}),root.set({name:"Fixture"}),other.set({name:"Other"}),
 root.collection("revenueSharePayments").doc("pay").set({status:"approved",platformAmountDue:125,createdAt:now,reviewedBy:uid,slipVerificationProvider:"manual"}),
 root.collection("hybridBillingPaymentAttempts").doc("attempt").set({status:"pending_review",tenantId:t,invoiceId:"2026-12-04:monthly:fixed",amount:590,submittedAt:now}),
 other.collection("revenueSharePayments").doc("pay").set({status:"pending",platformAmountDue:45,createdAt:now})]);
 const before=(await root.get()).updateTime;
 const result=await read(db,{uid},{tenantId:t});
 assert.equal(result.items.length,2);assert.equal(result.items.every(x=>x.tenantId===t),true);
 assert.equal(result.items.find(x=>x.invoiceKind==="delivery_daily").verifiedCents,null);
 assert.equal((await read(db,{uid},{tenantId:t,kind:"platform"})).items.length,1);
 assert.equal((await read(db,{uid},{tenantId:t,status:"verified"})).items.length,0);
 assert.equal((await read(db,{uid},{status:"pending"})).items.some(x=>x.tenantId===s),true);
 assert.equal((await root.get()).updateTime.isEqual(before),true);
 await assert.rejects(read(db,null,{}),{code:"unauthenticated"});
 await assert.rejects(read(db,{uid:"unknown"},{}),{code:"permission-denied"});
 }finally{await deleteApp(app);}
});
