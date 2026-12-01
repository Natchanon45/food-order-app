"use strict";
// Request-first wallet policy port from LUKKAJA 7e47e85f. No deployed
// endpoint or financial writer. A trusted server must establish readiness.
const {createHash}=require("node:crypto");
const {readCentralReceiver}=require("./platform-receiver-schema");
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const TTL=20*60*1000;
const PILOT_TTL=15*60*1000;
const fail=code=>{throw Error(code);};
function amountSatang(amount){
 if(typeof amount!=="string"||!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount))fail("TOPUP_AMOUNT_INVALID");
 const [whole,fraction=""]=amount.split(".");
 const n=Number(whole)*100+Number((fraction+"00").slice(0,2));
 if(!Number.isSafeInteger(n)||n<1000||n>99999999)fail("TOPUP_AMOUNT_INVALID");
 return n;
}
function receiverSnapshot(config){
 const r=readCentralReceiver(config);
 if(!r||!r.promptPayReady)fail("PLATFORM_PROMPTPAY_RECEIVER_NOT_READY");
 return {revision:r.revision,accountType:r.accountType,accountName:r.accountName,accountNumber:r.accountNumber,
  promptPayType:r.promptPayType,promptPayId:r.promptPayId};
}
function stateAt(row,now){
 if(row?.status==="pending"&&row.expiresAtMs<=now)return "expired";
 return row?.status||"";
}
// Only the trusted service may supply context. The browser must never
// assert the readiness flags. This contract itself does not establish them.
function planRequest({context,input,current,existing,now=Date.now()}={}){
 if(!context||context.method!=="bank_transfer"||
    context.collectionEnabled!==true||context.authorizedReceiptChannelReady!==true||
    context.tenantActive!==true||context.centralApproved!==true||
    !ID.test(context.tenantId||""))fail("PLATFORM_TOPUP_NOT_READY");
 if(!input||Object.keys(input).sort().join(",")!=="amount,referenceId"||
    !UUID.test(input.referenceId||"")||!Number.isSafeInteger(now))fail("TOPUP_REQUEST_INVALID");
 const amount=amountSatang(input.amount);
 const receiver=receiverSnapshot(context.receiverConfig);
 const fingerprint=createHash("sha256").update(JSON.stringify(receiver)).digest("hex");
 if(existing){
  if(existing.id!==input.referenceId||existing.tenantId!==context.tenantId||
     existing.amountSatang!==amount||existing.receiverFingerprint!==fingerprint||
     stateAt(existing,now)!=="pending")fail("TOPUP_IDEMPOTENCY_CONFLICT");
  return {created:false,item:existing};
 }
 if(current&&current.tenantId!==context.tenantId)fail("TOPUP_SCOPE_CONFLICT");
 if(current&&stateAt(current,now)==="pending")fail("TOPUP_ALREADY_PENDING");
 if(current&&current.amountSatang===amount){
  const until=current.status==="approved"?
   (current.approvedAtMs||current.expiresAtMs)+15*60*1000:current.expiresAtMs+20*60*1000;
  if(now<until)fail("TOPUP_RETRY_COOLDOWN");
 }
 return {created:true,item:{id:input.referenceId,tenantId:context.tenantId,
  amountSatang:amount,currency:"THB",receiver,receiverFingerprint:fingerprint,
  status:"pending",createdAtMs:now,expiresAtMs:now+(context.singleTenantPilot===true?PILOT_TTL:TTL),postedToRealWallet:false}};
}
function planCancel(row,tenant,now){
 if(!row||row.tenantId!==tenant||stateAt(row,now)!=="pending"||row.paymentObserved===true)
  fail("TOPUP_CANCEL_NOT_ALLOWED");
 return {...row,status:"canceled",expiresAtMs:Math.min(row.expiresAtMs,now)};
}
module.exports={amountSatang,receiverSnapshot,stateAt,planRequest,planCancel,TTL,PILOT_TTL};
