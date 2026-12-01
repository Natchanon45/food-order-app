"use strict";
// Isolated Superadmin Web entry point; existing Android and legacy callable
// contracts are unchanged. Reuse the original validated handlers verbatim.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const owner=require("./tenant-owner-operation");
const subscription=require("./subscription-admin");
const deletion=require("./tenant-safe-deletion");
const handlers=Object.freeze({
 createTenantOwner:owner.createTenantOwner,
 updateTenantOwner:owner.updateTenantOwner,
 getPlatformTenantOwnerOperation:owner.getPlatformTenantOwnerOperation,
 updateTenantSubscription:subscription.updateTenantSubscription,
 getPlatformTenantSubscriptionOperation:subscription.getPlatformTenantSubscriptionOperation,
 deleteTenant:deletion.deleteTenant,
 getPlatformTenantDeletionSafety:deletion.getPlatformTenantDeletionSafety,
 getPlatformTenantDeletionStatus:deletion.getPlatformTenantDeletionStatus,
});
exports.platformTenantManagementWeb=onCall({
 region:"asia-southeast1",memory:"256MiB",cpu:"gcf_gen1",
 concurrency:1,maxInstances:3,timeoutSeconds:120,
},async request=>{
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError("unauthenticated","Sign in required");
 const actor=(await getFirestore().collection("users").doc(uid).get()).data();
 if(actor?.role!=="super_admin"||actor.active!==true)
  throw new HttpsError("permission-denied","Active Superadmin required");
 const data=request.data;
 if(!data||typeof data!=="object"||Array.isArray(data)||
    Object.keys(data).length!==2||
    typeof data.command!=="string"||
    !Object.hasOwn(handlers,data.command)||
    !data.payload||typeof data.payload!=="object"||Array.isArray(data.payload))
  throw new HttpsError("invalid-argument","WEB_TENANT_COMMAND_INVALID");
 return handlers[data.command].run({...request,data:data.payload});
});
