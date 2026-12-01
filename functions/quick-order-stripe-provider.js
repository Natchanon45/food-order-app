"use strict";
const {FieldValue}=require("firebase-admin/firestore");
const S=require("./quick-order-payment-store"),P=require("./quick-order-stripe-policy");
const D=require("./stripe-connect-delivery-settlement");
const A=require("./stripe-connect-delivery-account")._test;
function configured(tenantId,key,hook,env=process.env){
 return env.GCLOUD_PROJECT==="chat-45754"&&env.PENGUIN_QUICK_ORDER_PAYMENT_ENABLED==="1"&&
 env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID===tenantId&&A.testKey(key)&&/^whsec_[A-Za-z0-9]{16,240}$/.test(hook||"")&&
 !env.FIRESTORE_EMULATOR_HOST&&env.FUNCTIONS_EMULATOR!=="true";
}
async function provider(path,{key,account,body,requestId}){
 const u=new URL("https://api.stripe.com"+path);
 if(!A.testKey(key)||!/^acct_[A-Za-z0-9]{8,240}$/.test(account)||u.origin!=="https://api.stripe.com"||
 !/^\/v1\/(checkout\/sessions(?:\/cs_test_[A-Za-z0-9_]+(?:\/expire)?)?|payment_intents\/pi_[A-Za-z0-9]+)$/.test(u.pathname)||
 (u.search&&u.pathname!=="/v1/checkout/sessions"))throw Error("POS_STRIPE_PROVIDER_INVALID");
 const r=await fetch("https://api.stripe.com"+path,{method:body?"POST":"GET",redirect:"error",
  headers:{Authorization:"Bearer "+key,"Stripe-Account":account,"Stripe-Version":D.CHECKOUT_API_VERSION,...(body?{"Content-Type":"application/x-www-form-urlencoded"}:{}),...(requestId?{"Idempotency-Key":requestId}:{})},
  ...(body?{body:body.toString()}:{}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("POS_STRIPE_PROVIDER_UNAVAILABLE");
 return r.json();
}
async function readyAccount(db,tenantId,key,readAccount=A.stripe){
 const ref=db.collection("stripeConnectDeliveryAccounts").doc(tenantId);
 const [a,c]=await db.getAll(ref,db.collection("stripeConnectDeliveryControl").doc("sandbox"));
 const row=a.data();
 if(!D.listenerReady(c.data(),tenantId)||row?.environment!=="test"||!/^acct_[A-Za-z0-9]{8,240}$/.test(row.accountId||""))throw Error("POS_STRIPE_UNAVAILABLE");
 const current=A.validateAccount(await readAccount(A.accountPath(row.accountId),{key}),row.accountId);
 if(!D.accountReady(current))throw Error("POS_STRIPE_UNAVAILABLE");
 return current.accountId;
}
async function open(db,d,key,call=provider){
 if(d.state==="checkout_open")return d;
 if(d.state!=="reserved"||d.reconciliationRequired||Date.now()-d.reservedAtMs>4*60000)throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
 const ref=S.refs(db,d.tenantId,d.displayId,d.orderId).draft;
 try{
  const session=await call("/v1/checkout/sessions",{key,account:d.accountId,body:P.body(d),requestId:"penguin-connect-pos-"+d.paymentId});
  const result=P.opened(d,session);
  if(!result)throw Error("POS_STRIPE_SESSION_INVALID");
  return await db.runTransaction(async tx=>{
   const x=(await tx.get(ref)).data();
   if(x?.paymentId!==d.paymentId)throw Error("POS_STRIPE_REFERENCE_CONFLICT");
   if(x.state==="checkout_open"&&x.sessionId===result.sessionId)return x;
   if(x.state!=="reserved")throw Error("POS_STRIPE_REFERENCE_CONFLICT");
   const patch={...result,state:"checkout_open",reconciliationRequired:false,updatedAt:FieldValue.serverTimestamp()};
   tx.update(ref,patch);return {...x,...patch};
  });
 }catch{
  // Ambiguous create: preserve lock; never release or make a second session.
  await db.runTransaction(async tx=>{const x=(await tx.get(ref)).data();if(x?.paymentId===d.paymentId&&x.state==="reserved")tx.update(ref,{reconciliationRequired:true});}).catch(()=>{});
  throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
 }
}
async function recoverReserved(db,d,key,call){
 if(d.state!=="reserved"||d.sessionId)return d;
 const ref=S.refs(db,d.tenantId,d.displayId,d.orderId).draft;
 let cursor="",found=null,complete=false;
 for(let page=0;page<3;page++){
  const q=new URLSearchParams({limit:"100","created[gte]":String(Math.floor(d.reservedAtMs/1000)-120)});
  if(cursor)q.set("starting_after",cursor);
  const list=await call("/v1/checkout/sessions?"+q.toString(),{key,account:d.accountId});
  if(list?.object!=="list"||!Array.isArray(list.data)||typeof list.has_more!=="boolean"||list.data.some(s=>s.livemode!==false||!/^cs_test_[A-Za-z0-9_]+$/.test(s.id||"")))throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
  for(const row of list.data){
   if(row.client_reference_id===d.paymentId||row.metadata?.paymentId===d.paymentId||row.metadata?.orderId===d.orderId){
    if(found||!P.sessionBound({...d,sessionId:row.id},row))throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
    found=row;
   }
  }
  if(!list.has_more){complete=true;break;}
  const last=list.data.at(-1)?.id;if(!last||last===cursor)break;cursor=last;
 }
 if(!complete)throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
 if(!found){
  if(Date.now()-d.reservedAtMs>=10*60000){
   await S.closeUnpaid(db,d,{method:d.method,accountId:d.accountId,paymentId:d.paymentId,state:"failed",verified:true,noSessionVerified:true});
   return {...d,state:"failed"};
  }
  return d;
 }
 return db.runTransaction(async tx=>{
  const x=(await tx.get(ref)).data();
  if(x?.paymentId!==d.paymentId)throw Error("POS_STRIPE_REFERENCE_CONFLICT");
  if(x.state!=="reserved")return x;
  const opened=P.opened(d,found);
  const patch={sessionId:found.id,checkoutUrl:opened?.checkoutUrl||"",state:opened?"checkout_open":"review",reconciliationRequired:false};
  tx.update(ref,patch);return {...x,...patch};
 });
}
async function reconcile(db,d,key,call=provider){
 if(d.state==="reserved")d=await recoverReserved(db,d,key,call);
 if(d.state==="paid"||!d.sessionId)return d.state;
 if(d.state!=="checkout_open"&&d.state!=="review")return d.state;
 const session=await call("/v1/checkout/sessions/"+d.sessionId,{key,account:d.accountId});
 if(!P.sessionBound(d,session))throw Error("POS_STRIPE_SESSION_INVALID");
 if(session.status==="complete"&&session.payment_status==="paid"){
  if(!/^pi_[A-Za-z0-9]{8,240}$/.test(session.payment_intent||""))throw Error("POS_STRIPE_PROOF_INVALID");
  const intent=await call("/v1/payment_intents/"+session.payment_intent,{key,account:d.accountId});
  const proof=P.paidProof(d,session,intent);
  if(!proof)throw Error("POS_STRIPE_PROOF_INVALID");
  await S.finishPaid(db,d,proof);return "paid";
 }
 let cancelledIntent=null;
 if(session.status==="expired"&&session.payment_intent){
  if(!/^pi_[A-Za-z0-9]+$/.test(session.payment_intent))throw Error("POS_STRIPE_PROOF_INVALID");
  cancelledIntent=await call("/v1/payment_intents/"+session.payment_intent,{key,account:d.accountId});
 }
 const proof=P.expiredProof(d,session,cancelledIntent);
 if(proof){await S.closeUnpaid(db,d,proof);return "expired";}
 if(session.status==="complete"||session.status==="expired"){
  const ref=S.refs(db,d.tenantId,d.displayId,d.orderId).draft;
  await db.runTransaction(async tx=>{
   const x=(await tx.get(ref)).data();
   if(x?.sessionId===d.sessionId&&x.state==="checkout_open")tx.update(ref,{state:"review"});
  });
 }
 return "pending";
}
async function cancel(db,d,key,call=provider){
 if(d.state!=="checkout_open"||!d.sessionId)throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
 const session=await call("/v1/checkout/sessions/"+d.sessionId,{key,account:d.accountId});
 if(!P.sessionBound(d,session))throw Error("POS_STRIPE_SESSION_INVALID");
 if(session.status!=="open"||session.payment_status!=="unpaid")return reconcile(db,d,key,call);
 if(session.payment_intent){
  if(!/^pi_[A-Za-z0-9]+$/.test(session.payment_intent))throw Error("POS_STRIPE_PROOF_INVALID");
  const i=await call("/v1/payment_intents/"+session.payment_intent,{key,account:d.accountId});
  if(i?.id!==session.payment_intent||i.livemode!==false||i.amount_received!==0||
   !["requires_payment_method","requires_confirmation","canceled"].includes(i.status))throw Error("POS_STRIPE_RECONCILIATION_REQUIRED");
 }
 // Stripe alone decides whether an open Checkout can expire. Never cancel a
 // confirmed or processing payment; if the result is uncertain retain the lock.
 await call("/v1/checkout/sessions/"+d.sessionId+"/expire",{key,account:d.accountId,body:new URLSearchParams(),requestId:"penguin-connect-pos-expire-"+d.paymentId});
 return reconcile(db,d,key,call);
}
// Existing Connect listener can delegate after authenticating the raw event.
// No changes to Delivery metadata, amount checks or settlement.
async function signedEvent(db,event,key,call=provider){
 const m=event?.data?.object?.metadata;
 if(m?.purpose!==P.PURPOSE||!/^[-A-Za-z0-9_]{8,128}$/.test(m.tenantId||"")||!/^[-A-Za-z0-9_]{8,128}$/.test(m.orderId||""))return "ignored";
 const d=(await db.collection("tenants").doc(m.tenantId).collection("quickOrderPaymentDrafts").doc(m.orderId).get()).data();
 if(!d||!P.eventMatches(d,event))return "ignored";
 return reconcile(db,d,key,call);
}
module.exports={configured,readyAccount,provider,open,reconcile,cancel,signedEvent,recoverReserved};
