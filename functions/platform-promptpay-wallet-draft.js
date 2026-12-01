"use strict";
// Pre-payment request only. Never issue QR, authorize payment, or write a wallet.
const {amountSatang}=require("./platform-promptpay-wallet-request-policy");
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fail=code=>{throw Error(code);};
const requests=db=>db.collection("platformPromptPayWalletDraftsV1");
const pointer=(db,id)=>db.collection("tenants").doc(id).collection("platformPromptPayWalletDraftStateV1").doc("active");
function view(row){
 if(!row)return null;
 return {id:row.id,tenantId:row.tenantId,amountSatang:row.amountSatang,
  currency:"THB",status:row.status,createdAtMs:row.createdAtMs,
  ...(row.status==="slip_submitted"?{fallbackTopupId:row.fallbackTopupId}:{}),
  payable:false,postedToRealWallet:false};
}
function actorScope(profile,auth,platform=false){
 if(profile?.active!==true||profile.emailVerificationRequired===true&&auth.token?.email_verified!==true)
  fail("DRAFT_ACCESS_DENIED");
 if(platform){if(profile.role!=="super_admin")fail("DRAFT_ACCESS_DENIED");return;}
 if(!["owner","admin"].includes(profile.role)||!ID.test(profile.tenantId||""))fail("DRAFT_ACCESS_DENIED");
 return profile.tenantId;
}
function exact(input,keys){return input&&typeof input==="object"&&!Array.isArray(input)&&Object.keys(input).sort().join(",")===keys;}
async function runDraft(db,auth,input,now=Date.now()){
 if(!ID.test(auth?.uid||""))fail("DRAFT_ACCESS_DENIED");
 if(!Number.isSafeInteger(now))fail("DRAFT_INVALID");
 const action=input?.action;
 if(!((["read","platform_list"].includes(action)&&exact(input,"action"))||
 (action==="create"&&exact(input,"action,amount,referenceId")&&UUID.test(input.referenceId||""))||
 (["cancel","fallback_status"].includes(action)&&exact(input,"action,referenceId")&&UUID.test(input.referenceId||""))))fail("DRAFT_INVALID");
 return db.runTransaction(async tx=>{
  const actor=(await tx.get(db.collection("users").doc(auth.uid))).data();
  if(action==="platform_list"){
   actorScope(actor,auth,true);
   const snap=await tx.get(requests(db).orderBy("createdAtMs","desc").limit(50));
   return {items:snap.docs.map(d=>view(d.data())),payable:false};
  }
  const tenantId=actorScope(actor,auth),tenant=db.collection("tenants").doc(tenantId);
  const [shop,settings,active]=await Promise.all([tx.get(tenant),tx.get(tenant.collection("settings").doc("lalamove")),tx.get(pointer(db,tenantId))]);
  if(shop.data()?.active!==true)fail("DRAFT_ACCESS_DENIED");
  const eligible=settings.data()?.accountMode==="fod_central"&&settings.data()?.fodCentralApproved===true;
  const activeId=active.data()?.referenceId;
  if(activeId!==undefined&&!UUID.test(activeId))fail("DRAFT_STATE_INVALID");
  const current=activeId?(await tx.get(requests(db).doc(activeId))).data():null;
  if(activeId&&(!current||current.id!==activeId||current.tenantId!==tenantId))fail("DRAFT_STATE_INVALID");
  if(action==="fallback_status"){
   const row=(await tx.get(requests(db).doc(input.referenceId))).data();
   if(!row||row.tenantId!==tenantId||row.id!==input.referenceId||
      row.payable!==false||row.postedToRealWallet!==false)fail("DRAFT_FALLBACK_NOT_AVAILABLE");
   if(row.status==="draft"&&current?.id===row.id)
    return {state:"draft",referenceId:row.id,amountSatang:row.amountSatang,payable:false};
   if(row.status!=="slip_submitted"||!UUID.test(row.fallbackTopupId||""))
    fail("DRAFT_FALLBACK_NOT_AVAILABLE");
   const topup=(await tx.get(tenant.collection("lalamoveWalletTopups").doc(row.fallbackTopupId))).data();
   if(!topup||topup.draftReferenceId!==row.id||
      typeof topup.amount!=="number"||Math.abs(topup.amount*100-row.amountSatang)>0.000001||
      topup.currency!=="THB")fail("DRAFT_FALLBACK_NOT_AVAILABLE");
   // This confirms submission only, not actual payment or credit.
   return {state:"slip_submitted",referenceId:row.id,amountSatang:row.amountSatang,
    topupId:row.fallbackTopupId,payable:false};
  }
  if(action==="read")return {item:view(current),eligible,payable:false};
  if(action==="cancel"){
   if(!current||current.id!==input.referenceId||current.status!=="draft")fail("DRAFT_CANCEL_NOT_ALLOWED");
   const canceled={...current,status:"canceled",canceledAtMs:now};
   tx.set(requests(db).doc(current.id),canceled);tx.delete(pointer(db,tenantId));
   return {item:view(canceled),eligible,payable:false};
  }
  if(!eligible)fail("DRAFT_NOT_ELIGIBLE");
  const amount=amountSatang(input.amount),ref=requests(db).doc(input.referenceId);
  const existing=(await tx.get(ref)).data();
  if(existing){
   if(existing.tenantId!==tenantId||existing.amountSatang!==amount||existing.status!=="draft"||current?.id!==existing.id)fail("DRAFT_CONFLICT");
   return {item:view(existing),eligible,payable:false};
  }
  if(current)fail("DRAFT_ALREADY_EXISTS");
  const row={id:input.referenceId,tenantId,amountSatang:amount,currency:"THB",status:"draft",createdAtMs:now,
   payable:false,postedToRealWallet:false};
  tx.create(ref,row);tx.set(pointer(db,tenantId),{referenceId:row.id});
  return {item:view(row),eligible,payable:false};
 });
}
// Optional link from the EXISTING authenticated slip submission flow.
 // This records navigation/history only, never authorizes payment. Read and
 // finalize inside the same transaction as the existing slip record.
async function readSlipFallback(tx,db,tenantId,draftId,amount,topupId){
 if(!UUID.test(draftId||"")||!UUID.test(topupId||"")||!ID.test(tenantId||""))
  fail("DRAFT_FALLBACK_INVALID");
 const ref=requests(db).doc(draftId),activeRef=pointer(db,tenantId);
 const [snapshot,active]=await Promise.all([tx.get(ref),tx.get(activeRef)]);
 const row=snapshot.data();
 if(!row||row.id!==draftId||row.tenantId!==tenantId||row.status!=="draft"||
    row.payable!==false||row.postedToRealWallet!==false||
    active.data()?.referenceId!==draftId)fail("DRAFT_FALLBACK_NOT_AVAILABLE");
 if(!Number.isSafeInteger(amount)||row.amountSatang!==amount)fail("DRAFT_FALLBACK_AMOUNT_MISMATCH");
 return {ref,activeRef,row,topupId};
}
function finishSlipFallback(tx,link,now=Date.now()){
 tx.set(link.ref,{...link.row,status:"slip_submitted",fallbackTopupId:link.topupId,
  fallbackSubmittedAtMs:now});
 tx.delete(link.activeRef);
}
module.exports={runDraft,readSlipFallback,finishSlipFallback};
