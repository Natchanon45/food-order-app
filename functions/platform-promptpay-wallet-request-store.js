"use strict";
// Internal request persistence only. No exported Firebase endpoint,
// notification access, receipt ingestion, or balance/ledger mutation.
const {amountSatang,planRequest,planCancel,stateAt}=require("./platform-promptpay-wallet-request-policy");
const UID=/^[A-Za-z0-9_-]{1,128}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function denied(){throw Error("TOPUP_ACCESS_DENIED");}
function validateActor(auth){
 if(!auth||typeof auth.uid!=="string"||!UID.test(auth.uid))denied();
}
function scope(profile,auth){
 if(profile?.active!==true||!["owner","admin"].includes(profile.role)||
    !UID.test(profile.tenantId||"")||
    profile.emailVerificationRequired===true&&auth.token?.email_verified!==true)denied();
 return profile.tenantId;
}
function view(row,now){
 if(!row)return null;
 return {id:row.id,amountSatang:row.amountSatang,currency:row.currency,
  status:stateAt(row,now),createdAtMs:row.createdAtMs,expiresAtMs:row.expiresAtMs,
  postedToRealWallet:false};
}
function refs(db,tenantId){
 const tenant=db.collection("tenants").doc(tenantId);
 return {tenant,settings:tenant.collection("settings").doc("lalamove"),
  active:tenant.collection("platformPromptPayWalletStateV1").doc("active"),
  requests:tenant.collection("platformPromptPayWalletRequestsV1"),
  receiver:db.collection("platformPrivateSettings").doc("receiptReceiver")};
}
// Central amount hold: deliberately global across all merchant wallet requests,
 // including receiver configuration changes. This is NOT bank proof and does
 // not reserve amounts used by other product/payment flows.
const AMOUNT_HOLD_MS=20*60*1000;
function amountHoldRef(db,item){
 if(!Number.isSafeInteger(item.amountSatang)||item.amountSatang<1000||item.amountSatang>99999999)
  throw Error("TOPUP_AMOUNT_HOLD_INVALID");
 return db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+item.amountSatang);
}
function ownsHold(hold,item){
 return hold?.tenantId===item.tenantId&&hold.referenceId===item.id&&
  hold.amountSatang===item.amountSatang&&hold.currency==="THB"&&
  Number.isSafeInteger(hold.expiresAtMs)&&hold.expiresAtMs>=item.expiresAtMs&&
  Number.isSafeInteger(hold.blockedUntilMs)&&hold.blockedUntilMs===hold.expiresAtMs+AMOUNT_HOLD_MS;
}
function validHold(hold,amount){
 return hold&&UID.test(hold.tenantId||"")&&UUID.test(hold.referenceId||"")&&
  hold.amountSatang===amount&&hold.currency==="THB"&&
  Number.isSafeInteger(hold.expiresAtMs)&&Number.isSafeInteger(hold.blockedUntilMs)&&
  hold.blockedUntilMs===hold.expiresAtMs+AMOUNT_HOLD_MS&&
  ["reserved","canceled"].includes(hold.status);
}
// A future authorized service must provide a readiness reader using this
// same transaction, not a client boolean. No default readiness implementation.
// Pilot is an internal server-only entry point. The private configuration
// permits exactly one tenant and one full amount. It is NOT evidence of payment
// or provider readiness. Never enable it from a client or a device request.
async function checkPilot(tx,db,tenantId,input){
 const pilot=(await tx.get(db.collection("platformPrivateSettings").doc("promptPayWalletPilot"))).data();
 if(!pilot||pilot.enabled!==true||!UID.test(pilot.tenantId||"")||
    pilot.tenantId!==tenantId||!Number.isSafeInteger(pilot.amountSatang)||
    pilot.amountSatang<1000||pilot.amountSatang>99999999)
  throw Error("TOPUP_PILOT_NOT_ALLOWED");
 if(amountSatang(input?.amount)!==pilot.amountSatang)
  throw Error("TOPUP_PILOT_AMOUNT_MISMATCH");
}
async function createWalletRequest(db,auth,input,readAuthorizedReadiness,now=Date.now(),singleTenantPilot=false){
 validateActor(auth);
 if(typeof readAuthorizedReadiness!=="function")throw Error("AUTHORIZED_RECEIPT_CHANNEL_REQUIRED");
 if(!UUID.test(input?.referenceId||""))throw Error("TOPUP_REQUEST_INVALID");
 return db.runTransaction(async tx=>{
  const tenantId=scope((await tx.get(db.collection("users").doc(auth.uid))).data(),auth);
  if(singleTenantPilot)await checkPilot(tx,db,tenantId,input);
  const r=refs(db,tenantId), target=r.requests.doc(input.referenceId);
  const [tenant,settings,receiver,active,existing,readiness]=await Promise.all([
   tx.get(r.tenant),tx.get(r.settings),tx.get(r.receiver),tx.get(r.active),tx.get(target),
   readAuthorizedReadiness(tx,db)]);
  const pointer=active.data()?.referenceId;
  if(pointer!==undefined&&!UUID.test(pointer))throw Error("TOPUP_ACTIVE_POINTER_INVALID");
  const current=pointer?(await tx.get(r.requests.doc(pointer))).data():null;
  if(pointer&&!current)throw Error("TOPUP_ACTIVE_POINTER_INVALID");
  const result=planRequest({context:{tenantId,tenantActive:tenant.data()?.active===true,
   centralApproved:settings.data()?.accountMode==="fod_central"&&settings.data()?.fodCentralApproved===true,
   receiverConfig:receiver.data(),method:readiness?.method,singleTenantPilot,
   collectionEnabled:readiness?.collectionEnabled,
   authorizedReceiptChannelReady:readiness?.authorizedReceiptChannelReady},
   input,current,existing:existing.data(),now});
  const holdRef=amountHoldRef(db,result.item);
  const hold=(await tx.get(holdRef)).data();
  if(hold!==undefined&&!validHold(hold,result.item.amountSatang))throw Error("TOPUP_AMOUNT_HOLD_INVALID");
  if(result.created){
   if(hold&&now<hold.blockedUntilMs)throw Error("TOPUP_AMOUNT_RESERVED");
   tx.set(holdRef,{tenantId,referenceId:result.item.id,amountSatang:result.item.amountSatang,
    currency:"THB",status:"reserved",expiresAtMs:result.item.expiresAtMs,
    blockedUntilMs:result.item.expiresAtMs+AMOUNT_HOLD_MS});
   tx.create(target,result.item);
   tx.set(r.active,{referenceId:result.item.id});
  }else if(!ownsHold(hold,result.item)||hold.status!=="reserved"){
   throw Error("TOPUP_AMOUNT_HOLD_INVALID");
  }
  // Do not issue actual payable QR in this internal store.
  return {created:result.created,item:view(result.item,now)};
 });
}
async function readWalletRequest(db,auth,now=Date.now()){
 validateActor(auth);
 return db.runTransaction(async tx=>{
  const tenantId=scope((await tx.get(db.collection("users").doc(auth.uid))).data(),auth);
  const r=refs(db,tenantId);
  const tenant=await tx.get(r.tenant);
  if(tenant.data()?.active!==true)denied();
  const pointer=(await tx.get(r.active)).data()?.referenceId;
  if(pointer===undefined)return null;
  if(!UUID.test(pointer))throw Error("TOPUP_ACTIVE_POINTER_INVALID");
  const row=(await tx.get(r.requests.doc(pointer))).data();
  if(!row||row.tenantId!==tenantId||row.id!==pointer)throw Error("TOPUP_ACTIVE_POINTER_INVALID");
  return view(row,now);
 });
}
async function cancelWalletRequest(db,auth,input,now=Date.now()){
 validateActor(auth);
 if(!input||Object.keys(input).join(",")!=="referenceId"||!UUID.test(input.referenceId||""))
  throw Error("TOPUP_REQUEST_INVALID");
 return db.runTransaction(async tx=>{
  const tenantId=scope((await tx.get(db.collection("users").doc(auth.uid))).data(),auth);
  const r=refs(db,tenantId);
  if((await tx.get(r.tenant)).data()?.active!==true)denied();
  const pointer=(await tx.get(r.active)).data()?.referenceId;
  if(pointer!==input.referenceId)throw Error("TOPUP_CANCEL_NOT_ALLOWED");
  const ref=r.requests.doc(pointer);
  const row=(await tx.get(ref)).data();
  const canceled=planCancel(row,tenantId,now);
  const holdRef=amountHoldRef(db,row);
  const hold=(await tx.get(holdRef)).data();
  if(!validHold(hold,row.amountSatang)||!ownsHold(hold,row)||hold.status!=="reserved")
   throw Error("TOPUP_AMOUNT_HOLD_INVALID");
  // Never release early: a delayed transfer may still use the original amount.
  tx.set(holdRef,{...hold,status:"canceled"});
  tx.set(ref,canceled);
  return view(canceled,now);
 });
}
async function createPilotWalletRequest(db,auth,input,readAuthorizedReadiness,now=Date.now()){
 return createWalletRequest(db,auth,input,readAuthorizedReadiness,now,true);
}
module.exports={createWalletRequest,createPilotWalletRequest,readWalletRequest,cancelWalletRequest};
