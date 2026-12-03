import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const fence=require("./m7-legacy-cutover-fence");
test("legacy cutover fences fail closed on partial, malformed or mismatched ownership",()=>{
 const t="fixture-tenant",tenant={m7AdoptionId:"fixture-adoption",m7PolicyAdoptionEffectiveOn:"2026-12-03",billingPolicyVersion:"native_m7_v1"};
 const control={version:"native_m7_cutover_v1",tenantId:t,mode:"native_m7",adoptionId:"fixture-adoption",contractDigest:"a".repeat(64),effectiveOn:"2026-12-03"};
 assert.equal(fence.state({},null,t),"legacy");
 assert.equal(fence.state(tenant,null,t),"review");
 assert.equal(fence.state({},control,t),"review");
 assert.equal(fence.state(tenant,{...control,tenantId:"foreign"},t),"review");
 assert.equal(fence.state(tenant,control,t),"native");
 assert.equal(fence.independentHold({m7FinanceAccessStatus:"review_required"}),true);
 assert.equal(fence.independentHold({operationalSuspended:true}),true);
 assert.equal(fence.independentHold({revenueShareSuspended:true}),false);
});
test("actual old Revenue Share callable and subscription scheduler cannot change fenced tenant",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"}),db=getFirestore(app);
 try{
 const n=randomUUID(),tenantId="fixture-fence-"+n,uid="fixture-admin-"+n,slug="fixture-slug-"+n;
 const root=db.collection("tenants").doc(tenantId),index=db.collection("tenantSlugs").doc(slug);
 await Promise.all([root.set({active:true,slug,ownerUid:"fixture-owner",subscriptionStatus:"active",subscriptionExpiresAt:new Date("2020-01-01T00:00:00Z")}),
 index.set({active:true,tenantId,subscriptionStatus:"active"}),db.collection("users").doc(uid).set({active:true,role:"super_admin"})]);
 const rev=require("./revenue-share"),sub=require("./subscription-admin");
 const control=db.collection(fence.COLLECTION).doc(tenantId);
 await control.set({version:"incomplete"}); // deliberately incomplete, fail closed
 const before=(await root.get()).updateTime,slugBefore=(await index.get()).updateTime;
 const r=await rev.reconcileRevenueShare.run({auth:{uid,token:{email_verified:true}},data:{tenantId}});
 assert.equal(r.result.state,"m7_cutover_review");
 assert.equal(r.result.action,"none");
 await sub.syncExpiredTenants.run({});
 assert.equal((await root.get()).updateTime.isEqual(before),true);
 assert.equal((await index.get()).updateTime.isEqual(slugBefore),true);
 const payment=root.collection("revenueSharePayments").doc("fixture-payment-"+n);
 await payment.set({status:"pending"});
 await assert.rejects(rev.reviewRevenueSharePayment.run({auth:{uid,token:{email_verified:true}},data:{tenantId,paymentId:payment.id,action:"reject",note:"fixture"}}),/M7_LEGACY_WRITER_BLOCKED/);
 assert.equal((await payment.get()).data().status,"pending");
 // Demonstrate the existing expiry writer still works for a different legacy shop.
 const other=db.collection("tenants").doc(tenantId+"-legacy"),otherSlug=slug+"-legacy";
 await other.set({active:true,slug:otherSlug,subscriptionStatus:"active",subscriptionExpiresAt:new Date("2020-01-01T00:00:00Z")});
 await db.collection("tenantSlugs").doc(otherSlug).set({tenantId:other.id,active:true});
 await sub.syncExpiredTenants.run({});
 assert.equal((await other.get()).data().active,false);
 assert.equal((await root.get()).data().active,true);
 }finally{await deleteApp(app);}
});
