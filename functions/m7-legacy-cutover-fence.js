"use strict";
// A server-only cutover fence. The old billing writers must never mutate a
// tenant owned by a future native M7 engine. Nothing here authorizes M7;
// no function creates a production control record in this phase.
const {HttpsError}=require("./managed-email-callable");
const COLLECTION="m7NativeBillingControls";
const SHA=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9_-]{3,160}$/;
function state(tenant,control,tenantId){
 if(control==null&&!tenant?.m7AdoptionId&&!tenant?.m7PolicyAdoptionEffectiveOn&&tenant?.billingPolicyVersion!=="native_m7_v1")return "legacy";
 if(control?.version==="native_m7_cutover_v1"&&control.tenantId===tenantId&&control.mode==="native_m7"&&
 ID.test(control.adoptionId||"")&&SHA.test(control.contractDigest||"")&&control.adoptionId===tenant?.m7AdoptionId&&
 control.effectiveOn===tenant?.m7PolicyAdoptionEffectiveOn&&tenant?.billingPolicyVersion==="native_m7_v1")return "native";
 return "review";
}
const ref=(db,tenantId)=>db.collection(COLLECTION).doc(tenantId);
async function read(db,tenantId,tenant,tx=null){
 const r=ref(db,tenantId),snap=tx?await tx.get(r):await r.get();
 return state(tenant,snap.exists?snap.data():null,tenantId);
}
async function assertLegacy(tx,db,tenantRef,tenant=null){
 const fresh=tenant??(await tx.get(tenantRef)).data();
 if(!fresh||await read(db,tenantRef.id,fresh,tx)!=="legacy")
  throw new HttpsError("failed-precondition","M7_LEGACY_WRITER_BLOCKED");
}
function independentHold(t){
 return t?.operationalSuspended===true||t?.hybridBillingSuspended===true||t?.membershipSuspended===true||
 t?.suspended===true||["suspended","review_required"].includes(t?.m7FinanceAccessStatus)||
 ["expired","suspended","past_due","cancelled"].includes(String(t?.subscriptionStatus||"").toLowerCase())||
 t?.status==="suspended"||!!String(t?.suspensionReason||"").trim();
}
module.exports={COLLECTION,state,read,assertLegacy,independentHold};
