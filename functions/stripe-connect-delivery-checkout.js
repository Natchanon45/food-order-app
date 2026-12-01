"use strict";
// Separate Connect test-mode endpoint. The Wallet signing secret is not
// accepted here. Enable only after installing and verifying the listener.
const {onCall,onRequest,HttpsError}=require("./managed-email-callable");
const {defineSecret}=require("firebase-functions/params");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const P=require("./stripe-connect-delivery-settlement");
const qr=require("./payment-companion-qr-policy");
const keySecret=defineSecret("PENGUIN_STRIPE_WALLET_TEST_KEY");
const hookSecret=defineSecret("PENGUIN_STRIPE_CONNECT_DELIVERY_TEST_WEBHOOK");
const options={region:"asia-southeast1",cpu:"gcf_gen1",memory:"256MiB",timeoutSeconds:60,maxInstances:1,secrets:[keySecret,hookSecret]};
const safeKey=k=>typeof k==="string"&&/^sk_test_[A-Za-z0-9_]{8,240}$/.test(k);
const safeHook=k=>typeof k==="string"&&/^whsec_[A-Za-z0-9]{16,240}$/.test(k);
const envReady=(env,key,hook)=>env.GCLOUD_PROJECT==="chat-45754"&&env.PENGUIN_STRIPE_CONNECT_DELIVERY_ENABLED==="1"&&
 !env.FIRESTORE_EMULATOR_HOST&&env.FUNCTIONS_EMULATOR!=="true"&&qr.ID.test(env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID||"")&&safeKey(key)&&safeHook(hook);
function fail(code,msg){throw new HttpsError(code,msg);}
const safeDiagnostic=v=>typeof v==="string"&&/^[A-Za-z0-9_\[\].-]{1,120}$/.test(v)?v:null;
function providerFailure(status,body,requestId){
 const type=safeDiagnostic(body?.error?.type),code=safeDiagnostic(body?.error?.code),param=safeDiagnostic(body?.error?.param);
 const diagnostic={httpStatus:status,type,code,param,requestId:safeDiagnostic(requestId)};
 const error=Error("CONNECT_PROVIDER_UNAVAILABLE");
 // Only explicit parameter validation errors are safe to abandon. A timeout,
 // rate limit, idempotency error or unexpected response is always held.
 error.definitiveReject=status===400&&type==="invalid_request_error"&&
  ["parameter_unknown","parameter_invalid_empty","parameter_invalid_integer","parameter_missing","parameter_invalid_string","parameter_invalid_enum"].includes(code);
 error.diagnostic=diagnostic;
 return error;
}
async function provider(path,{key,account,body,requestId}){
 if(!safeKey(key)||!/^acct_[A-Za-z0-9]{8,240}$/.test(account))throw Error("CONNECT_PROVIDER_INVALID");
 const r=await fetch("https://api.stripe.com"+path,{method:body?"POST":"GET",redirect:"error",
  headers:{Authorization:"Bearer "+key,"Stripe-Account":account,"Stripe-Version":P.CHECKOUT_API_VERSION,...(body?{"Content-Type":"application/x-www-form-urlencoded"}:{}),...(requestId?{"Idempotency-Key":requestId}:{})},
  ...(body?{body:body.toString()}:{}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw providerFailure(r.status,await r.json().catch(()=>null),r.headers.get("request-id"));
 return r.json();
}
// Refresh only the configured, already-connected test account. A persisted
// lease bounds provider requests even with simultaneous storefront polls.
async function refreshCachedAccount(db,ref,cached,key,{now=Date.now(),readAccount=null}={}){
 if(P.accountReady(cached,now)&&now-Date.parse(cached.lastCheckedUTC)<25*60000)return cached;
 if(cached?.environment!=="test"||!/^acct_[A-Za-z0-9]{8,240}$/.test(cached.accountId||"")||!safeKey(key))return null;
 const claim=await db.runTransaction(async tx=>{
  const row=(await tx.get(ref)).data();
  if(row?.environment!=="test"||row.accountId!==cached.accountId)return {row:null};
  if(P.accountReady(row,now)&&now-Date.parse(row.lastCheckedUTC)<25*60000)return {row};
  if(Number(row.checkoutRefreshLeaseUntilMs)>now)return {row:P.accountReady(row,now)?row:null};
  tx.update(ref,{checkoutRefreshLeaseUntilMs:now+60000});
  return {claimed:true,accountId:row.accountId};
 });
 if(!claim.claimed)return claim.row;
 try{
  const A=require("./stripe-connect-delivery-account")._test;
  const current=A.validateAccount(await (readAccount||A.stripe)(A.accountPath(claim.accountId),{key}),claim.accountId);
  return await db.runTransaction(async tx=>{
   const row=(await tx.get(ref)).data();
   if(row?.environment!=="test"||row.accountId!==claim.accountId)return null;
   // Avoid overwriting a more recent merchant sync.
   if(Date.parse(row.lastCheckedUTC||"")>Date.parse(current.lastCheckedUTC))return row;
   tx.set(ref,{...current,checkoutRefreshLeaseUntilMs:now+60000},{merge:true});
   return current;
  });
 }catch{
  // A failed provider refresh never renews the existing timestamp.
  return null;
 }
}
async function availability(request,{db=getFirestore(),key,hook,env=process.env,readAccount=null}={}){
 const tenantId=request.data?.tenantId;
 const no={available:false,ready:false,environment:"sandbox",livePaymentsEnabled:false};
 if(!envReady(env,key,hook)||tenantId!==env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID)return no;
 const tenant=db.collection("tenants").doc(tenantId);
 const accountRef=db.collection("stripeConnectDeliveryAccounts").doc(tenantId);
 const [t,s,a,c,pub,priv,platform]=await db.getAll(tenant,tenant.collection("settings").doc("store"),accountRef,db.collection("stripeConnectDeliveryControl").doc("sandbox"),tenant.collection("settings").doc("lalamove"),tenant.collection("privateSettings").doc("lalamove"),db.collection("platformPrivateSettings").doc("lalamove"));
 const row=t.data()||{},store=s.data()||{};
 const eligible=row.active===true&&["both","restaurant_cafe"].includes(row.businessType||"both")&&
 !row.operationalSuspended&&!row.revenueShareSuspended&&!row.hybridBillingSuspended&&
 !["expired","suspended"].includes(String(row.subscriptionStatus||"").toLowerCase())&&row.status!=="suspended"&&
 P.deliveryReady(store,pub.data(),priv.data(),platform.data())&&P.listenerReady(c.data(),tenantId);
 const open=store.deliveryStripeEnabled===true&&require("./delivery-opening-hours").getDeliveryOpeningStatus(store,new Date()).open;
 const account=eligible&&open?await refreshCachedAccount(db,accountRef,a.data(),key,{readAccount}):a.data();
 const ready=eligible&&P.accountReady(account);
 return {...no,ready,available:ready&&open};
}
async function customerStatus(request,{db=getFirestore(),env=process.env}={}){
 const {tenantId,orderId,capability}=request.data||{};
 if(env.GCLOUD_PROJECT!=="chat-45754"||tenantId!==env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID||!qr.ID.test(orderId||""))
  fail("permission-denied","CONNECT_STATUS_UNAVAILABLE");
 const d=(await db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+orderId).get()).data();
 if(!d||d.tenantId!==tenantId||d.orderId!==orderId||!qr.verifyCapability(capability,d.capabilityDigest))
  fail("permission-denied","CONNECT_STATUS_UNAVAILABLE");
 const terminal=["expired","failed"].includes(d.state);
 // No account id, signing secret, payment id, capability digest or
 // customer PII leaves this endpoint before verified payment.
 return {order:{id:orderId,billNo:d.billNo,tenantId,orderType:"delivery",paymentMethod:"stripe_connect",
  stripeEnvironment:"test",status:terminal?"cancelled":"pending",paymentStatus:terminal?"unpaid":"pending_verification",totalAmount:d.amountSatang/100},
  paid:d.state==="paid",checkoutUrl:d.state==="checkout_open"&&!d.reconciliationRequired&&Date.now()<d.capabilityExpiresMs?P.checkoutUrl(d.checkoutUrl):""};
}
// An ambiguous reservation may be released only after the original create
// window has closed and the connected TEST account has been checked. The
// original request used a fixed expiry at reservation +35m; Stripe requires
// >=30m at creation. Ten minutes includes a five-minute safety margin.
function canCheckAbandoned(d,now=Date.now()){
 return d?.environment==="test"&&d.state==="reserved"&&!d.sessionId&&d.reconciliationRequired===true&&
  Number.isSafeInteger(d.reservedAtMs)&&now-d.reservedAtMs>=10*60000&&
  /^[a-f0-9]{64}$/.test(d.paymentId||"")&&/^acct_[A-Za-z0-9]{8,240}$/.test(d.accountId||"");
}
async function noProviderSession(d,call,key){
 let cursor="";
 // Every page must be successfully read; a match, malformed response,
 // uncertain mode, or pagination limit keeps the original attempt locked.
 for(let page=0;page<3;page++){
  const q=new URLSearchParams({limit:"100","created[gte]":String(Math.floor(d.reservedAtMs/1000)-120)});
  if(cursor)q.set("starting_after",cursor);
  const r=await call("/v1/checkout/sessions?"+q.toString(),{key,account:d.accountId});
  if(r?.object!=="list"||!Array.isArray(r.data)||typeof r.has_more!=="boolean"||
    r.data.some(s=>s?.livemode!==false||!/^cs_test_[A-Za-z0-9_]{8,240}$/.test(s.id||"")))return false;
  if(r.data.some(s=>s.client_reference_id===d.paymentId||s.metadata?.paymentId===d.paymentId||s.metadata?.orderId===d.orderId))return false;
  if(!r.has_more)return true;
  const last=r.data.at(-1)?.id;
  if(!last||last===cursor)return false;
  cursor=last;
 }
 return false;
}
async function previousAttemptClosed(db,{tenantId,orderId,accountId,key,call,now=Date.now()}){
 const ref=db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+orderId);
 const canonical=db.collection("tenants").doc(tenantId).collection("orders").doc(orderId);
 const [snap,order]=await db.getAll(ref,canonical),d=snap.data();
 if(!d||order.exists||d.tenantId!==tenantId||d.orderId!==orderId||d.accountId!==accountId||d.environment!=="test")return false;
 if(d.state==="failed"&&!d.reconciliationRequired&&!d.sessionId&&(d.providerRejected===true||d.noSessionConfirmed===true))return true;
 if(!canCheckAbandoned(d,now)||!await noProviderSession(d,call,key))return false;
 return db.runTransaction(async tx=>{
  const [fresh,actual]=await tx.getAll(ref,canonical),x=fresh.data();
  if(actual.exists||!canCheckAbandoned(x,now)||x.paymentId!==d.paymentId||x.accountId!==d.accountId||x.reservedAtMs!==d.reservedAtMs)return false;
  tx.update(ref,{state:"failed",noSessionConfirmed:true,reconciliationRequired:false,providerReconciledAt:FieldValue.serverTimestamp()});
  return true;
 });
}
// The broker sets these signed custom claims only after verifying Google
// authentication and email_verified. Do not trust order/profile email,
// a default staff Firebase token, or a guest-supplied address.
function verifiedGoogleCheckoutEmail(auth){
 const token=auth?.token;
 if(!/^cust_[a-f0-9]{28}$/.test(auth?.uid||"")||
  token?.firebase?.sign_in_provider!=="custom"||
  token.customerContext!==true||token.customerGoogle!==true)return "";
 return P.validCheckoutEmail(token.customerEmail)?token.customerEmail:"";
}
async function checkout(request,{db=getFirestore(),key,hook,env=process.env,call=provider}={}){
 if(!envReady(env,key,hook))fail("failed-precondition","CONNECT_DELIVERY_SANDBOX_DISABLED");
 const {tenantId,orderId,slug,order}=request.data||{};
 if(tenantId!==env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID||!qr.ID.test(orderId||"")||
  typeof slug!=="string"||!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(slug)||!order||JSON.stringify(order).length>50000)
  fail("invalid-argument","CONNECT_ORDER_INVALID");
 const slugRow=(await db.collection("tenantSlugs").doc(slug).get()).data();
 if(slugRow?.tenantId!==tenantId)fail("failed-precondition","CONNECT_STORE_MISMATCH");
 const ready=await availability(request,{db,key,hook,env});
 if(!ready.available)fail("failed-precondition","CONNECT_DELIVERY_SANDBOX_DISABLED");
 const saved=(await db.collection("stripeConnectDeliveryAccounts").doc(tenantId).get()).data();
 if(!P.accountReady(saved))fail("failed-precondition","CONNECT_ACCOUNT_STATUS_STALE");
 const accountApi=require("./stripe-connect-delivery-account")._test;
 const current=accountApi.validateAccount(await accountApi.stripe(accountApi.accountPath(saved.accountId),{key}),saved.accountId);
 const accountRef=db.collection("stripeConnectDeliveryAccounts").doc(tenantId);
 const persisted=await db.runTransaction(async tx=>{
  const row=(await tx.get(accountRef)).data();
  if(row?.environment!=="test"||row.accountId!==current.accountId)return false;
  if(Date.parse(row.lastCheckedUTC||"")>Date.parse(current.lastCheckedUTC))return P.accountReady(row);
  tx.set(accountRef,current,{merge:true});
  return P.accountReady(current);
 });
 if(!persisted||!P.accountReady(current))fail("failed-precondition","CONNECT_PROVIDER_ACCOUNT_REQUIRES_REVIEW");
 let reserved;
 try{reserved=await P.reserve(db,{tenantId,orderId,slug,order});}
 catch(error){
  if(error instanceof HttpsError)throw error;
  const reason=String(error?.message||"");
  if(reason==="CONNECT_ATTEMPT_ALREADY_RESERVED"){
   let closed=false;
   try{closed=await previousAttemptClosed(db,{tenantId,orderId,accountId:current.accountId,key,call});}catch{}
   fail("failed-precondition",closed?"CONNECT_PREVIOUS_CHECKOUT_CLOSED":"CONNECT_CHECKOUT_REQUIRES_REVIEW");
  }
  if(/^(CONNECT|QR|DELIVERY_NOTIFICATION)_[A-Z0-9_]{1,80}$/.test(reason))fail("failed-precondition",reason);
  throw error;
 }
 const {record,token}=reserved;
 if(record.accountId!==current.accountId)fail("failed-precondition","CONNECT_ACCOUNT_CHANGED");
 const ref=db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+orderId);
 try{
  // Stripe test account header routes the charge to the merchant. No
  // application fee, transfer, platform balance, wallet credit or payout.
  const s=await call("/v1/checkout/sessions",{key,account:record.accountId,
   body:P.checkoutBody(record,record.reservedAtMs,verifiedGoogleCheckoutEmail(request.auth)),requestId:"penguin-connect-delivery-"+record.paymentId});
  const d={...record,sessionId:s.id};
  const url=P.checkoutUrl(s.url);
  if(!url||!P.sessionBound(d,s)||s.status!=="open"||s.payment_status!=="unpaid")
    throw Error("CONNECT_PROVIDER_RESPONSE_INVALID");
  await db.runTransaction(async tx=>{
   const existing=(await tx.get(ref)).data();
   if(existing?.paymentId!==record.paymentId||existing.state!=="reserved")throw Error("CONNECT_RESERVATION_CONFLICT");
   tx.update(ref,{sessionId:s.id,checkoutUrl:url,state:"checkout_open",updatedAt:FieldValue.serverTimestamp()});
  });
  return {orderId,billNo:record.billNo,checkoutUrl:url,capability:token,environment:"sandbox"};
 }catch(error){
  const reason=safeDiagnostic(error?.message);
  console.warn("Stripe Connect checkout stopped",{reason,provider:error?.diagnostic||null});
  if(error?.definitiveReject===true){
   const released=await db.runTransaction(async tx=>{
    const saved=(await tx.get(ref)).data();
    if(saved?.paymentId!==record.paymentId||saved.state!=="reserved"||saved.sessionId)return false;
    tx.update(ref,{state:"failed",providerRejected:true,reconciliationRequired:false,updatedAt:FieldValue.serverTimestamp()});
    return true;
   }).catch(()=>false);
   if(released)fail("failed-precondition","CONNECT_CHECKOUT_REJECTED");
  }
  // Never create another charge after an ambiguous provider response.
  await ref.update({reconciliationRequired:true}).catch(()=>{});
  fail("unavailable","CONNECT_CHECKOUT_REQUIRES_REVIEW");
 }
}
async function webhook(req,res,{db=getFirestore(),key,hook,env=process.env,call=provider}={}){
 if(req.method!=="POST")return res.status(405).send("Method not allowed");
 // Existing sessions remain settleable when the create gate is disabled.
 if(env.GCLOUD_PROJECT!=="chat-45754"||!safeKey(key)||!safeHook(hook))return res.status(503).send("Not configured");
 if(!P.verifyWebhook(req.rawBody,req.get("stripe-signature"),hook))return res.status(400).send("Invalid signature");
 let event;try{event=JSON.parse(req.rawBody.toString("utf8"));}catch{return res.status(400).send("Invalid event");}
 const m=event?.data?.object?.metadata||{};
 if(m.purpose==="penguin_connect_quick_order"){
  if(event.livemode!==false||m.tenantId!==env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID)return res.status(200).send("Ignored");
  try{return res.status(200).send(await require("./quick-order-stripe-provider").signedEvent(db,event,key,call));}
  catch{return res.status(503).send("Retry");}
 }
 if(m.purpose!=="penguin_connect_delivery"||event.livemode!==false)return res.status(200).send("Ignored");
 if(!qr.ID.test(m.tenantId||"")||!qr.ID.test(m.orderId||"")||m.tenantId!==env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID)
  return res.status(200).send("Ignored");
 try{
  const d=(await db.collection("stripeConnectDeliveryDrafts").doc(m.tenantId+"_"+m.orderId).get()).data();
  if(!d)return res.status(200).send("Unknown");
  const outcome=P.eventOutcome(d,event);
  if(outcome==="reject"||outcome==="pending")return res.status(200).send(outcome);
  let session,intent;
  if(outcome==="paid"){
   session=await call("/v1/checkout/sessions/"+d.sessionId,{key,account:d.accountId});
   const pi=session.payment_intent;
   if(!/^pi_[A-Za-z0-9]{8,240}$/.test(pi||""))return res.status(503).send("Payment reconciliation needed");
   intent=await call("/v1/payment_intents/"+pi,{key,account:d.accountId});
  }
  const result=await P.settle(db,{event,session,intent});
  return res.status(result==="rejected"||result==="review"?503:200).send(result);
 }catch{return res.status(503).send("Retry");}
}
exports.createStripeConnectDeliveryCheckout=onCall(options,request=>checkout(request,{key:keySecret.value(),hook:hookSecret.value()}));
exports.stripeConnectDeliveryWebhook=onRequest(options,(req,res)=>webhook(req,res,{key:keySecret.value(),hook:hookSecret.value()}));
exports.getStripeConnectDeliveryAvailability=onCall(options,request=>availability(request,{key:keySecret.value(),hook:hookSecret.value()}));
exports.getStripeConnectDeliveryCustomerStatus=onCall({region:"asia-southeast1",cpu:"gcf_gen1",memory:"256MiB",timeoutSeconds:25,maxInstances:2},request=>customerStatus(request));
exports._test={checkout,webhook,envReady,availability,customerStatus,providerFailure,canCheckAbandoned,noProviderSession,previousAttemptClosed,refreshCachedAccount,verifiedGoogleCheckoutEmail};
