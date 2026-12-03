"use strict";
// Port of LUKKAJA platform_line_auto_match.go notification witness policy.
// This is an observed LINE message, NOT a bank-signed receipt.
const {createHash}=require("node:crypto");
const {sources}=require("./payment-companion-policy");
const SHA=/^[a-f0-9]{64}$/;
const integer=Number.isSafeInteger;
function witness(item,current,confirmed,now){
 if(!confirmed||!current?.ready||!SHA.test(current.revision||"")||!item||
  !String(item.source||"").startsWith("line_")||item.appPackage!=="jp.naver.line.android"||
  sources[item.source]!==current.bankCode||item.receiverSuffix!=="X-"+current.accountLast4||
  !integer(item.amountSatang)||item.amountSatang<=0||!integer(now)||!integer(item.observedMs)||
  now<item.observedMs-2000||now>item.observedMs+60000)return null;
 const observedOnly=item.timeBasis==="device_observed_only";
 if(observedOnly){
  if(item.bankMs!==item.observedMs||now>item.observedMs+30000)return null;
 }else if(item.timeBasis!=="bank_display_time"||!integer(item.bankMs)||
  item.bankMs>item.observedMs+120000||item.bankMs<item.observedMs-300000)return null;
 const first=observedOnly?item.observedMs:item.bankMs;
 const last=!observedOnly&&item.source==="line_scb_connect"&&first%60000===0?
  Math.min(first+59999,item.observedMs,now):first;
 const minute=new Date(first).toISOString().slice(0,16);
 const fingerprint=createHash("sha256").update(["platform-line-notice-v1",item.source,String(item.amountSatang),
  item.receiverSuffix,observedOnly?"device_observed_only":"bank_reported",observedOnly?"observed:"+minute:minute].join("\n")).digest("hex");
 return {fingerprint,first,last,observedMs:item.observedMs,receivedMs:now,
  amountSatang:item.amountSatang,receiverRevision:current.revision,trustLevel:"observed_not_bank_signed",paymentVerified:false};
}
function walletCandidate({witness:w,request:r,hold:h,receiver,collection,activeRef,tenant,settings,wallet,now}){
 if(!w||w.paymentVerified!==false||collection?.configured!==true||collection.selectedMethod!=="bank_transfer"||
  tenant?.active!==true||settings?.accountMode!=="fod_central"||settings.fodCentralApproved!==true||
  !r||!h||h.purpose&&h.purpose!=="wallet_topup"||r.purpose&&r.purpose!=="wallet_topup"||r.status!=="pending"||r.postedToRealWallet===true||h.status!=="reserved"||
  r.id!==h.referenceId||r.referenceId!==h.referenceId||r.tenantId!==h.tenantId||activeRef!==r.id||
  r.currency!=="THB"||h.currency!=="THB"||r.amountSatang!==w.amountSatang||h.amountSatang!==w.amountSatang||
  !integer(r.createdAtMs)||!integer(r.expiresAtMs)||r.createdAtMs>=r.expiresAtMs||
  h.expiresAtMs!==r.expiresAtMs||now>=r.expiresAtMs||r.createdAtMs>w.last||w.first>r.expiresAtMs||
  w.first>w.last||w.observedMs<r.createdAtMs||w.receivedMs<r.createdAtMs)return null;
 if(!receiver?.promptPayReady||!r.receiver||["revision","accountType","bankCode","accountNumber","accountName","promptPayType","promptPayId"].some(k=>r.receiver[k]!==receiver[k]))return null;
 const before=wallet?.balance;
 if(wallet?.currency!=="THB"||typeof before!=="number"||!Number.isFinite(before)||before<0||
  !integer(Math.round(before*100))||Math.abs(before*100-Math.round(before*100))>1e-6)return null;
 const cents=Math.round(before*100),after=cents+w.amountSatang;
 if(!integer(after)||after>10000000000)return null;
 return {balanceBefore:cents/100,balanceAfter:after/100,amount:w.amountSatang/100};
}
module.exports={witness,walletCandidate};
