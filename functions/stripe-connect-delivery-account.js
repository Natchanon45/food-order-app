"use strict";
// Accounts v2 port of LUKKAJA SC2. This module cannot create payments,
// authorize fulfillment, or set provider approval. Only test credentials.
const {onCall,HttpsError}=require("./managed-email-callable");
const {defineSecret}=require("firebase-functions/params");
const {getFirestore}=require("firebase-admin/firestore");
const {randomUUID}=require("node:crypto");
const stripeKey=defineSecret("PENGUIN_STRIPE_WALLET_TEST_KEY");
const version="2026-07-29.dahlia"; // Same version as LUKKAJA HTTP adapter.
const includes=["defaults","identity","configuration.merchant","requirements"];
const acct=/^acct_[A-Za-z0-9]{8,240}$/;
const id=/^[A-Za-z0-9_-]{8,128}$/;
const origin="https://penguin-food.web.app";
const fail=(code,message)=>{throw new HttpsError(code,message);};
function configured(env=process.env){
 return env.GCLOUD_PROJECT==="chat-45754"&&!env.FIRESTORE_EMULATOR_HOST&&env.FUNCTIONS_EMULATOR!=="true"&&id.test(env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID||"");
}
function testKey(key){return typeof key==="string"&&/^sk_test_[A-Za-z0-9_]{8,240}$/.test(key);}
function state(row={},enabled=false,listener=false){
 const connected=row.environment==="test"&&acct.test(row.accountId||"");
 const ready=enabled&&listener&&require("./stripe-connect-delivery-settlement").accountReady(row);
 return {source:"tenant_stripe_connect_accounts",flow:"direct_charges",environment:"sandbox",
  merchantOwnsFunds:true,platformCollectsDeliveryProceeds:false,livePaymentsEnabled:false,paymentEnabled:ready,
  accountStatus:ready?"ready_for_sandbox":connected?"pending_verification":"not_connected",connectedAccountMasked:connected?"acct_••••"+row.accountId.slice(-4):"",
  chargesEnabled:connected&&row.chargesEnabled===true,payoutsEnabled:connected&&row.payoutsEnabled===true,
  promptpayStatus:connected&&["not_requested","active","pending","inactive","unavailable"].includes(row.promptpayStatus)?row.promptpayStatus:"unavailable",
  lastCheckedUTC:connected&&typeof row.lastCheckedUTC==="string"?row.lastCheckedUTC:"",
  requirementsClear:false,providerReview:"pending",providerReviewRequired:true,
  onboardingEnabled:enabled,statusSyncEnabled:enabled&&connected,sc3SandboxCheckoutReady:ready,sc4ConnectedWebhookReady:enabled&&listener,
  connectedCheckoutPublicEnabled:ready,currency:"THB",country:"TH",connectAPI:"accounts_v2"};
}
function validateAccount(a,expected=""){
 if(a?.object!=="v2.core.account"||a.livemode!==false||!acct.test(a.id||"")||(expected&&a.id!==expected)||
  a.dashboard!=="full"||String(a.identity?.country||"").toUpperCase()!=="TH"||
  a.defaults?.responsibilities?.fees_collector!=="stripe"||a.defaults?.responsibilities?.losses_collector!=="stripe"||
  !a.applied_configurations?.includes("merchant"))fail("failed-precondition","CONNECT_PROVIDER_ACCOUNT_REQUIRES_REVIEW");
 const c=a.configuration?.merchant?.capabilities||{};
 const raw=c.promptpay_payments?.status;
 return {environment:"test",accountId:a.id,accountApiVersion:"accounts_v2",country:"TH",currency:"THB",
  chargesEnabled:c.card_payments?.status==="active",payoutsEnabled:c.stripe_balance?.payouts?.status==="active",
  promptpayStatus:raw===undefined?"not_requested":["active","pending","inactive"].includes(raw)?raw:"unavailable",
  requirementsClear:false,providerReview:"pending",lastCheckedUTC:new Date().toISOString()};
}
function hostedLink(a){
 let u;try{u=new URL(a?.url||"");}catch{fail("unavailable","CONNECT_ONBOARDING_LINK_RETRY_AVAILABLE");}
 if(a.object!=="account_link"||!Number.isFinite(a.expires_at)||a.expires_at<=Date.now()/1000||
  u.origin!=="https://connect.stripe.com"||u.username||u.password||u.search||u.hash||!u.pathname.startsWith("/setup/")||u.pathname.length>=600)
  fail("unavailable","CONNECT_ONBOARDING_LINK_RETRY_AVAILABLE");
 return u.href;
}
function accountBody(reservation){
 return {dashboard:"full",identity:{country:"TH",entity_type:reservation.entityType},
  configuration:{merchant:{capabilities:{card_payments:{requested:true},promptpay_payments:{requested:true}}}},
  defaults:{currency:"thb",responsibilities:{fees_collector:"stripe",losses_collector:"stripe"}},
  contact_email:reservation.email,display_name:reservation.storeName,include:includes};
}
async function stripe(path,{key,body,requestId,form=false}={}){
 if(!testKey(key))fail("failed-precondition","CONNECT_PLATFORM_SANDBOX_ACCOUNT_UNAVAILABLE");
 let response;
 try{
  response=await fetch("https://api.stripe.com"+path,{method:body?"POST":"GET",redirect:"error",
   headers:{Authorization:"Bearer "+key,...(path.startsWith("/v2/")?{"Stripe-Version":version}:{}),
    ...(body?{"Content-Type":form?"application/x-www-form-urlencoded":"application/json"}:{}),
    ...(requestId?{"Idempotency-Key":requestId}:{})},
   ...(body?{body:form?body.toString():JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
 }catch{fail("unavailable","CONNECT_PROVIDER_STATUS_UNAVAILABLE");}
 if(!response.ok)fail("unavailable","CONNECT_PROVIDER_STATUS_UNAVAILABLE");
 return response.json();
}
function accountPath(account){
 if(!acct.test(account))fail("failed-precondition","CONNECT_NO_CONNECTED_ACCOUNT");
 const q=new URLSearchParams();includes.forEach((v,i)=>q.set("include["+i+"]",v));
 return "/v2/core/accounts/"+account+"?"+q.toString();
}
async function authorize(db,request,mutate){
 if(!request.auth?.uid)fail("unauthenticated","Sign-in required");
 const p=(await db.collection("users").doc(request.auth.uid).get()).data();
 if(p?.active!==true||!id.test(p.tenantId||"")||!(mutate?["owner"]:["owner","admin"]).includes(p.role))
  fail("permission-denied","CONNECT_OWNER_ONLY");
 const tenant=db.collection("tenants").doc(p.tenantId),snap=await tenant.get(),row=snap.data();
 if(row?.active!==true||!["both","restaurant_cafe"].includes(row.businessType||"both"))fail("permission-denied","CONNECT_TENANT_UNAVAILABLE");
 if(mutate&&(row.operationalSuspended||row.revenueShareSuspended||row.hybridBillingSuspended))fail("permission-denied","CONNECT_TENANT_UNAVAILABLE");
 return {tenantId:p.tenantId,tenant,row,ref:db.collection("stripeConnectDeliveryAccounts").doc(p.tenantId)};
}
async function handle(request,{db=getFirestore(),key,provider=stripe,env=process.env}={}){
 const data=request.data||{},action=data.action;
 const allowed={status:["action"],onboarding:["action","entityType","acknowledgeSandbox"],sync:["action"],promptpay:["action","acknowledgeSandbox"]};
 if(!Object.hasOwn(allowed,action)||Object.keys(data).some(k=>!allowed[action].includes(k)))fail("invalid-argument","CONNECT_REQUEST_INVALID");
 const scope=await authorize(db,request,action!=="status");
 const enabled=configured(env)&&env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID===scope.tenantId&&testKey(key);
 const {ref}=scope;
 const listener=enabled&&env.PENGUIN_STRIPE_CONNECT_DELIVERY_ENABLED==="1"&&require("./stripe-connect-delivery-settlement").listenerReady((await db.collection("stripeConnectDeliveryControl").doc("sandbox").get()).data(),scope.tenantId);
 if(action==="status")return state((await ref.get()).data(),enabled,listener);
 if(!enabled)fail("failed-precondition","CONNECT_SANDBOX_ONBOARDING_DISABLED");
 if(action==="onboarding"){
  if(data.acknowledgeSandbox!==true||!["individual","company"].includes(data.entityType))fail("invalid-argument","CONNECT_SANDBOX_CONSENT_REQUIRED");
  const store=(await scope.tenant.collection("settings").doc("store").get()).data()||{};
  const email=String(scope.row.ownerEmail||request.auth.token?.email||"").trim();
  const storeName=String(store.shopName||scope.row.shopName||scope.row.name||"").trim().slice(0,120);
  const reservation=await db.runTransaction(async tx=>{
   const row=(await tx.get(ref)).data()||{};
   if(row.environment==="test"&&acct.test(row.accountId||""))return row;
   if(row.reservation){
    // An ambiguous create is never retried beyond Stripe's idempotency
    // retention window, or with a changed request.
    if(!Number.isFinite(row.reservation.at)||Date.now()-row.reservation.at>=20*3600000||row.reservation.entityType!==data.entityType)
      fail("failed-precondition","CONNECT_CREATION_REQUIRES_OPERATOR_RECONCILIATION");
    return row;
   }
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!storeName)fail("failed-precondition","CONNECT_MERCHANT_PROFILE_INCOMPLETE");
   const next={environment:"test",reservation:{id:randomUUID(),at:Date.now(),email,storeName,entityType:data.entityType}};
   tx.set(ref,next);return next;
  });
  let accountId=reservation.accountId;
  if(!accountId){
   let account;
   try{account=await provider("/v2/core/accounts",{key,body:accountBody(reservation.reservation),requestId:"penguin-sc2-"+reservation.reservation.id});}
   catch{fail("unavailable","CONNECT_PROVIDER_CREATION_REQUIRES_REVIEW");}
   const confirmed=validateAccount(account);
   await db.runTransaction(async tx=>{
    const current=(await tx.get(ref)).data();
    if(current?.reservation?.id!==reservation.reservation.id||(current.accountId&&current.accountId!==confirmed.accountId))
      fail("failed-precondition","CONNECT_CREATION_REQUIRES_OPERATOR_RECONCILIATION");
    tx.set(ref,confirmed,{merge:true});
   });
   accountId=confirmed.accountId;
  }
  const link=await provider("/v1/account_links",{key,form:true,body:new URLSearchParams({account:accountId,type:"account_onboarding",refresh_url:origin+"/admin?stripe_connect_refresh=1",return_url:origin+"/admin?stripe_connect_return=1"})});
  return {environment:"sandbox",livePaymentsEnabled:false,paymentEnabled:false,onboardingUrl:hostedLink(link)};
 }
 const current=(await ref.get()).data()||{};
 if(current.environment!=="test"||!acct.test(current.accountId||""))fail("failed-precondition","CONNECT_NO_CONNECTED_ACCOUNT");
 let confirmed=validateAccount(await provider(accountPath(current.accountId),{key}),current.accountId);
 if(action==="promptpay"){
  if(data.acknowledgeSandbox!==true)fail("invalid-argument","CONNECT_SANDBOX_CONSENT_REQUIRED");
  if(confirmed.promptpayStatus!=="not_requested")fail("failed-precondition","CONNECT_PROMPTPAY_ALREADY_REQUESTED");
  confirmed=validateAccount(await provider("/v2/core/accounts/"+current.accountId,{key,requestId:"penguin-sc2-promptpay-"+current.accountId,
   body:{configuration:{merchant:{capabilities:{promptpay_payments:{requested:true}}}},include:includes}}),current.accountId);
 }
 await db.runTransaction(async tx=>{
  const row=(await tx.get(ref)).data();
  if(row?.environment!=="test"||row.accountId!==confirmed.accountId)fail("failed-precondition","CONNECT_PROVIDER_ACCOUNT_REQUIRES_REVIEW");
  tx.set(ref,confirmed,{merge:true});
 });
 return state(confirmed,enabled,listener);
}
exports.getStripeConnectDeliveryAccount=onCall({region:"asia-southeast1",cpu:"gcf_gen1",memory:"256MiB",timeoutSeconds:60,maxInstances:1,secrets:[stripeKey]},request=>handle(request,{key:stripeKey.value()}));
exports._test={state,validateAccount,hostedLink,accountBody,accountPath,testKey,configured,handle,stripe};
