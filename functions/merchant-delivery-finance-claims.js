"use strict";
// Reserve a provider-matched Delivery proof and the common finance claims
// atomically. Historical claims are never erased, and a different order
// cannot reuse a file or either bank reference alias.
const {createHash}=require("node:crypto");
const {claimRefs,legacyClaimRefs,createClaimsInTransaction}=require("./finance-slip-claims");
const {FieldValue}=require("firebase-admin/firestore");
async function reserveMatchedDeliveryProof({db,tenantId,orderId,proofRef,proofData,sha256,referenceId,transRef}){
 if(!/^[A-Za-z0-9_-]{3,160}$/.test(tenantId||"")||!/^[A-Za-z0-9_-]{8,128}$/.test(orderId||"")||
 proofRef?.path!=="tenants/"+tenantId+"/deliverySlipChecks/"+orderId||
 proofData?.status!=="matched"||proofData.tenantId!==tenantId||proofData.orderId!==orderId||
 !referenceId&&!transRef)throw Error("MERCHANT_DELIVERY_CLAIM_INPUT");
 const evidence={sha256,referenceId,transRef};
 const shared=claimRefs(db,evidence),legacy=legacyClaimRefs(db,evidence);
 const fingerprint=createHash("sha256").update(JSON.stringify(shared.map(r=>r.id))).digest("hex");
 const own=row=>row?.tenantId===tenantId&&row?.orderId===orderId;
 const ownShared=row=>row?.channel==="merchant_delivery"&&row.tenantId===tenantId&&row.recordId===orderId;
 // Preserve the old primary lookup contract for existing Delivery readers.
 const primary=String(transRef||referenceId).trim();
 const oldRef=db.collection("platformSlipUsedReferences").doc(createHash("sha256").update(primary).digest("hex"));
 return db.runTransaction(async tx=>{
  const [proof,...claims]=await Promise.all([tx.get(proofRef),...shared.map(r=>tx.get(r)),...legacy.map(r=>tx.get(r))]);
  const common=claims.slice(0,shared.length),history=claims.slice(shared.length);
  if(common.some(s=>s.exists&&!ownShared(s.data())))return false;
  if(history.some((s,i)=>s.exists&&(legacy[i].parent.id==="lalamoveWalletTopupDedupe"||!own(s.data()))))return false;
  const existing=proof.data();
  if(proof.exists&&existing?.status==="matched"){
   // A replay must describe the same matched proof, not overwrite it.
   if(!own(existing)||existing.transRef!==proofData.transRef||existing.amountCents!==proofData.amountCents||
     existing.slipPath!==proofData.slipPath||existing.itemsSignature!==proofData.itemsSignature||
     existing.financeClaimFingerprint!==fingerprint)return false;
  }
  const timestamp=FieldValue.serverTimestamp();
  createClaimsInTransaction(tx,shared.filter((_,i)=>!common[i].exists),{channel:"merchant_delivery",tenantId,recordId:orderId},timestamp);
  const oldIndex=legacy.findIndex(r=>r.path===oldRef.path);
  if(oldIndex<0)throw Error("MERCHANT_DELIVERY_LEGACY_CLAIM_MISSING");
  if(!history[oldIndex].exists)tx.create(oldRef,{tenantId,orderId,transRef:primary,checkedAt:timestamp});
  if(!proof.exists||existing?.status!=="matched")tx.set(proofRef,{...proofData,financeClaimFingerprint:fingerprint});
  return true;
 });
}
module.exports={reserveMatchedDeliveryProof};
