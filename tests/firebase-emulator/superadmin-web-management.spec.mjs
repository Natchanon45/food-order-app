import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
if(process.env.GCLOUD_PROJECT!=="demo-penguin-hybrid"||
 !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||""))
 throw Error("DEMO_EMULATOR_REQUIRED");
const {initializeApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
initializeApp({projectId:"demo-penguin-hybrid"});
const db=getFirestore();
const fn=require("./platform-tenant-management-web").platformTenantManagementWeb;
test("web-only management requires active Superadmin and rejects non-allowlisted commands",async()=>{
 const actor="web-mgmt-admin",owner="web-mgmt-owner",disabled="web-mgmt-disabled";
 await Promise.all([
 db.doc("users/"+actor).set({role:"super_admin",active:true}),
 db.doc("users/"+owner).set({role:"owner",active:true}),
 db.doc("users/"+disabled).set({role:"super_admin",active:false}),
 ]);
 const data={command:"getPlatformTenantDeletionSafety",payload:{tenantId:"missing-store"}};
 for(const uid of [owner,disabled])await assert.rejects(fn.run({auth:{uid},data}),e=>e.code==="permission-denied");
 await assert.rejects(fn.run({data}),e=>e.code==="unauthenticated");
 for(const command of ["constructor","__proto__","payment","platformConnectDeviceNotifications"])
 await assert.rejects(fn.run({auth:{uid:actor},data:{...data,command}}),e=>e.code==="invalid-argument");
 await assert.rejects(fn.run({auth:{uid:actor},data:{...data,auth:{uid:owner}}}),e=>e.code==="invalid-argument");
 // An allowed request reaches the original handler and keeps its own validation.
 await assert.rejects(fn.run({auth:{uid:actor},data:{command:"updateTenantSubscription",payload:{}}}),e=>e.code==="invalid-argument");
});
