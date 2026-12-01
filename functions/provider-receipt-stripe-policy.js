"use strict";
// Internal, offline-testable candidate for official Stripe receipts. NOT an
// HTTP endpoint, Android receiver, API client, or payment settlement handler.
// All account bindings and retrieved evidence must originate on the server.
// Never call this with client-supplied account, event or intent objects.
const {webhookVerified}=require("./m7-stripe-test-provider-policy");
const {normalizeProviderReceipt}=require("./provider-receipt-contract");
const ACCOUNT=/^acct_[A-Za-z0-9]{12,80}$/;
const EVENT=/^evt_[A-Za-z0-9_]{8,240}$/;
const INTENT=/^pi_[A-Za-z0-9_]{8,240}$/;
const reject=()=>{throw Error("STRIPE_RECEIPT_EVIDENCE_REJECTED");};
function validAccount(v){return typeof v==="string"&&ACCOUNT.test(v);}
function intentShape(v){
 return v&&v.object==="payment_intent"&&INTENT.test(v.id||"")&&
  v.livemode===true&&v.status==="succeeded"&&v.currency==="thb"&&
  Number.isSafeInteger(v.amount_received)&&v.amount_received>0&&
  v.amount_received<=10_000_000_000&&
  v.amount===v.amount_received&&
  Array.isArray(v.payment_method_types)&&v.payment_method_types.length===1&&
  v.payment_method_types[0]==="promptpay"&&
  !v.transfer_data&&!v.on_behalf_of;
}
function eventShape(e,now){
 return e&&e.object==="event"&&EVENT.test(e.id||"")&&
  e.type==="payment_intent.succeeded"&&e.livemode===true&&
  Number.isSafeInteger(e.created)&&e.created>0&&e.created*1000<=now+300000&&
  intentShape(e.data?.object);
}
function sameEvent(a,b){
 return a.id===b.id&&a.created===b.created&&a.account===b.account&&
  a.data.object.id===b.data.object.id&&
  a.data.object.amount_received===b.data.object.amount_received;
}
// A single authorized Stripe account maps to exactly one scope. Do not use
// metadata, request headers, or client-supplied tenant IDs to choose a scope.
function prepareStripeReceipt({raw,signature,signingSecret,binding,retrievedEvent,retrievedIntent,retrievedAccount,now=Date.now()}={}){
 if(!Number.isFinite(now)||!binding||binding.enabled!==true||
    !validAccount(binding.accountId)||retrievedAccount?.id!==binding.accountId||
    retrievedAccount?.object!=="account"||
    !webhookVerified(raw,signature,signingSecret,Math.floor(now/1000)))reject();
 let event;
 try{event=JSON.parse(raw.toString("utf8"));}catch{reject();}
 if(!eventShape(event,now)||!eventShape(retrievedEvent,now)||
    !sameEvent(event,retrievedEvent)||!intentShape(retrievedIntent))reject();
 // Connected-account events carry account. Direct-account events may omit it;
 // the trusted retrieval client is required to verify its own account first.
 if(event.account!==undefined&&event.account!==binding.accountId)reject();
 if(retrievedIntent.id!==event.data.object.id||
    retrievedIntent.amount_received!==event.data.object.amount_received)reject();
 const canonicalBinding={provider:"stripe",connectionId:binding.accountId,
  scope:binding.scope,tenantId:binding.tenantId};
 const canonicalEvent={transactionId:retrievedIntent.id,currency:"THB",
  amountMinor:retrievedIntent.amount_received,occurredAt:new Date(event.created*1000).toISOString()};
 // Validate and derive the existing deduplicated, non-settling receipt shape.
 // Deliberately return no raw event, account ID, customer data or metadata.
 return normalizeProviderReceipt(canonicalBinding,canonicalEvent,now);
}
module.exports={prepareStripeReceipt};
