"use strict";
// Native M7 collection contract. No client-supplied amount or payment state.
// QR observation is not bank settlement; Stripe TEST is never LIVE.
const {digest}=require("./m7-normalized-journal-store");
const SHA=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PURPOSE="penguin_m7_invoice_live";
const QR_PURPOSE="m7_invoice";
const WALLET_PURPOSE="wallet_topup";
const TTL=20*60*1000, BUFFER=20*60*1000;
const cents=n=>Number.isSafeInteger(n)&&n>0&&n<=99999999;
const check=(v,c)=>{if(!v)throw Error("M7_COLLECTION_"+c);};
const holdOccupied=(h,now)=>!!h&&(!["reserved","canceled","approved","observed","expired"].includes(h.status)||
 !Number.isSafeInteger(h.expiresAtMs)||!Number.isSafeInteger(h.blockedUntilMs)||
 Math.max(h.expiresAtMs,h.blockedUntilMs)>now);
function receiverDigest(r){
 check(r?.promptPayReady===true&&Number.isSafeInteger(r.revision)&&r.revision>0&&
 typeof r.accountType==="string"&&typeof r.accountNumber==="string"&&typeof r.accountName==="string"&&
 typeof r.promptPayType==="string"&&typeof r.promptPayId==="string","RECEIVER");
 return digest(["penguin-m7-beneficiary-v1",r.revision,r.accountType,r.accountNumber,r.accountName,r.promptPayType,r.promptPayId]);
}
function quote(i){
 check(i&&ID.test(i.tenantId||"")&&SHA.test(i.candidateKey||"")&&SHA.test(i.immutableDigest||"")&&
 SHA.test(i.beneficiaryDigest||"")&&["monthly","yearly","delivery_daily"].includes(i.kind)&&
 cents(i.grossCents)&&Number.isSafeInteger(i.appliedCreditCents)&&i.appliedCreditCents>=0&&
 i.appliedCreditCents<i.grossCents&&i.syntheticBankCents===0&&
 ["issued","pending_review"].includes(i.status),"INVOICE_NOT_PAYABLE");
 check(i.kind!=="yearly"||i.appliedCreditCents===0,"YEARLY_CREDIT");
 return {tenantId:i.tenantId,invoiceKey:i.candidateKey,invoiceDigest:i.immutableDigest,beneficiaryDigest:i.beneficiaryDigest,
 kind:i.kind,amountSatang:i.grossCents-i.appliedCreditCents,currency:"THB"};
}
function qrRequest({invoice,referenceId,receiver,now}){
 const q=quote(invoice);
 check(invoice.status==="issued"&&UUID.test(referenceId||"")&&Number.isSafeInteger(now)&&receiverDigest(receiver)===q.beneficiaryDigest,"QR_QUOTE");
 const request={...q,purpose:QR_PURPOSE,id:referenceId,referenceId,receiverRevision:receiver.revision,
 status:"pending",createdAtMs:now,expiresAtMs:now+TTL};
 const hold={purpose:QR_PURPOSE,tenantId:q.tenantId,invoiceKey:q.invoiceKey,invoiceDigest:q.invoiceDigest,
 referenceId,amountSatang:q.amountSatang,currency:"THB",status:"reserved",expiresAtMs:request.expiresAtMs,
 blockedUntilMs:request.expiresAtMs+BUFFER};
 return {request,hold};
}
function invoiceCandidate({witness:w,request:r,hold:h,invoice,receiver,confirmedReceiverRevision,collection,activeRef,now}){
 try{
  const q=quote(invoice);
  if(!w||w.paymentVerified!==false||w.trustLevel!=="observed_not_bank_signed"||!SHA.test(w.fingerprint||"")||
   collection?.configured!==true||collection.selectedMethod!=="bank_transfer"||!r||!h||r.purpose!==QR_PURPOSE||h.purpose!==QR_PURPOSE||
   r.status!=="pending"||h.status!=="reserved"||r.id!==r.referenceId||r.id!==h.referenceId||activeRef!==r.id||
   invoice.status!=="pending_review"||invoice.pendingAttemptId!==r.id||
   Object.keys(q).some(k=>r[k]!==q[k])||["tenantId","invoiceKey","invoiceDigest","amountSatang","currency"].some(k=>h[k]!==r[k])||
   w.amountSatang!==r.amountSatang||!SHA.test(confirmedReceiverRevision||"")||w.receiverRevision!==confirmedReceiverRevision||receiverDigest(receiver)!==r.beneficiaryDigest||receiver.revision!==r.receiverRevision||
   !Number.isSafeInteger(now)||!Number.isSafeInteger(r.createdAtMs)||r.expiresAtMs!==r.createdAtMs+TTL||
   h.expiresAtMs!==r.expiresAtMs||now>=r.expiresAtMs||w.first>w.last||r.createdAtMs>w.last||w.first>r.expiresAtMs||
   w.observedMs<r.createdAtMs||w.receivedMs<r.createdAtMs||w.receivedMs!==now)return null;
  return {referenceId:r.id,invoiceKey:r.invoiceKey,amountSatang:r.amountSatang,noticeFingerprint:w.fingerprint,
   status:"observed",paymentVerified:false,canSettleMoney:false};
 }catch{return null;}
}
// This checks independently retrieved session/intent objects, not redirects
// or webhook payload alone. Actual live API retrieval still needs integration.
function stripePayment({invoice,attempt,session,intent,account}){
 try{
 const q=quote(invoice),a=attempt;
 const meta=m=>m?.purpose===PURPOSE&&m.tenantId===q.tenantId&&m.invoiceKey===q.invoiceKey&&
  m.invoiceDigest===q.invoiceDigest&&m.attemptId===a.id&&m.kind===q.kind;
 const method=v=>Array.isArray(v)&&v.length===1&&v[0]==="promptpay";
 return !!a&&UUID.test(a.id||"")&&a.purpose===PURPOSE&&a.mode==="live"&&a.status==="checkout_ready"&&
  Object.keys(q).every(k=>a[k]===q[k])&&invoice.status==="pending_review"&&invoice.pendingAttemptId===a.id&&
  /^acct_[A-Za-z0-9]{12,80}$/.test(account||"")&&a.accountId===account&&
  /^cs_live_[A-Za-z0-9]{8,240}$/.test(session?.id||"")&&a.sessionId===session.id&&session.livemode===true&&
  session.mode==="payment"&&session.status==="complete"&&session.payment_status==="paid"&&
  session.currency==="thb"&&session.amount_total===q.amountSatang&&session.client_reference_id===a.id&&meta(session.metadata)&&method(session.payment_method_types)&&
  /^pi_[A-Za-z0-9]{8,240}$/.test(intent?.id||"")&&session.payment_intent===intent.id&&intent.livemode===true&&
  intent.status==="succeeded"&&intent.currency==="thb"&&intent.amount===q.amountSatang&&intent.amount_received===q.amountSatang&&
  !intent.transfer_data&&!intent.on_behalf_of&&meta(intent.metadata)&&method(intent.payment_method_types);
 }catch{return false;}
}
const walletHold=h=>!h?.purpose||h.purpose===WALLET_PURPOSE;
module.exports={PURPOSE,QR_PURPOSE,WALLET_PURPOSE,TTL,BUFFER,holdOccupied,walletHold,receiverDigest,quote,qrRequest,invoiceCandidate,stripePayment};
