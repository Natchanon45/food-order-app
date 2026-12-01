"use strict";
// Checkout on the store's connected TEST account, with distinct POS metadata.
// Same Stripe proof requirements as Delivery; never use a redirect as proof.
const D=require("./stripe-connect-delivery-settlement");
const PURPOSE="penguin_connect_quick_order";
const ACCOUNT=/^acct_[A-Za-z0-9]{8,240}$/;
const SESSION=/^cs_test_[A-Za-z0-9]{8,240}$/;
const INTENT=/^pi_[A-Za-z0-9]{8,240}$/;
const ID=/^[A-Za-z0-9_-]{8,128}$/;
const valid=d=>d?.method==="stripe_connect"&&d.environment==="test"&&ACCOUNT.test(d.accountId||"")&&ID.test(d.tenantId||"")&&ID.test(d.orderId||"")&&/^B\d{6}-\d{5,10}$/.test(d.billNo||"")&&/^[a-f0-9]{64}$/.test(d.paymentId||"")&&Number.isSafeInteger(d.amountSatang)&&d.amountSatang>0&&d.amountSatang<=100000000;
function metadata(d){return {purpose:PURPOSE,tenantId:d.tenantId,orderId:d.orderId,paymentId:d.paymentId,billNo:d.billNo};}
const bound=(d,m)=>Object.entries(metadata(d)).every(([k,v])=>m?.[k]===v);
function body(d){
 if(!valid(d)||!Number.isSafeInteger(d.reservedAtMs))throw Error("POS_STRIPE_DRAFT_INVALID");
 const ret="https://penguin-food.web.app/quick-order-payment-return.html";
 const p=new URLSearchParams({mode:"payment",expires_at:String(Math.floor(d.reservedAtMs/1000)+35*60),
  "line_items[0][price_data][currency]":"thb","line_items[0][price_data][unit_amount]":String(d.amountSatang),
  "line_items[0][price_data][product_data][name]":"POS "+d.billNo,"line_items[0][quantity]":"1",
  "allowed_payment_method_types[0]":"card","allowed_payment_method_types[1]":"promptpay",
  client_reference_id:d.paymentId,success_url:ret,cancel_url:ret});
 for(const [k,v] of Object.entries(metadata(d))){p.set("metadata["+k+"]",v);p.set("payment_intent_data[metadata]["+k+"]",v);}
 return p;
}
function sessionBound(d,s){
 return valid(d)&&SESSION.test(d.sessionId||"")&&s?.object==="checkout.session"&&s.id===d.sessionId&&s.livemode===false&&s.mode==="payment"&&s.currency==="thb"&&s.amount_total===d.amountSatang&&s.client_reference_id===d.paymentId&&bound(d,s.metadata);
}
function opened(d,s){
 if(!sessionBound({...d,sessionId:s?.id},s)||s.status!=="open"||s.payment_status!=="unpaid"||!D.checkoutUrl(s.url))return null;
 return {sessionId:s.id,checkoutUrl:D.checkoutUrl(s.url)};
}
function paidProof(d,s,i){
 if(!sessionBound(d,s)||s.status!=="complete"||s.payment_status!=="paid"||!INTENT.test(i?.id||"")||
 s.payment_intent!==i.id||i.object!=="payment_intent"||i.livemode!==false||i.status!=="succeeded"||i.currency!=="thb"||
 i.amount!==d.amountSatang||i.amount_received!==d.amountSatang||!bound(d,i.metadata)||i.transfer_data||i.application_fee_amount)return null;
 return {method:d.method,amountSatang:d.amountSatang,reference:i.id,accountId:d.accountId,sessionId:d.sessionId,paymentId:d.paymentId,verified:true};
}
function expiredProof(d,s,i=null){
 if(!sessionBound(d,s)||s.status!=="expired"||s.payment_status!=="unpaid")return null;
 if(s.payment_intent&&(!INTENT.test(i?.id||"")||i.id!==s.payment_intent||i.object!=="payment_intent"||i.livemode!==false||
 i.status!=="canceled"||i.currency!=="thb"||i.amount!==d.amountSatang||i.amount_received!==0||!bound(d,i.metadata)||i.transfer_data||i.application_fee_amount))return null;
 return {method:d.method,state:"expired",accountId:d.accountId,sessionId:d.sessionId,paymentId:d.paymentId,verified:true};
}
function eventMatches(d,e){
 return e?.object==="event"&&e.livemode===false&&e.account===d.accountId&&/^evt_[A-Za-z0-9]+$/.test(e.id||"")&&
 ["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired"].includes(e.type)&&sessionBound(d,e.data?.object);
}
module.exports={PURPOSE,metadata,body,sessionBound,opened,paidProof,expiredProof,eventMatches};
