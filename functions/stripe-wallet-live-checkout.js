"use strict";
const {onCall,onRequest,HttpsError}=require("./managed-email-callable");
const {defineSecret}=require("firebase-functions/params");
const {getFirestore}=require("firebase-admin/firestore");
const {createHash}=require("node:crypto");
const p=require("./stripe-wallet-live-policy");
const ledger=require("./stripe-wallet-live-ledger");
const billing=require("./stripe-wallet-sandbox-merchant");
const stripeKey=defineSecret("PENGUIN_STRIPE_WALLET_LIVE_KEY");
const webhookKey=defineSecret("PENGUIN_STRIPE_WALLET_LIVE_WEBHOOK");
const options={region:"asia-southeast1",timeoutSeconds:60,secrets:[stripeKey,webhookKey]};
const types=new Set(["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired"]);
function config(){
 if(process.env.FUNCTIONS_EMULATOR==="true"||process.env.FIRESTORE_EMULATOR_HOST||process.env.FIREBASE_AUTH_EMULATOR_HOST||
  (process.env.GCLOUD_PROJECT||process.env.GCP_PROJECT||process.env.GOOGLE_CLOUD_PROJECT)!=="chat-45754")return null;
 const tenantId=process.env.PENGUIN_STRIPE_WALLET_LIVE_TENANT_ID||"",accountId=process.env.PENGUIN_STRIPE_WALLET_LIVE_ACCOUNT_ID||"";
 const maxSatang=Number(process.env.PENGUIN_STRIPE_WALLET_LIVE_MAX_SATANG),key=stripeKey.value(),hook=webhookKey.value();
 if(!p.TENANT.test(tenantId)||!p.ACCOUNT.test(accountId)||!p.liveKey(key)||!p.hookKey(hook)||
  !Number.isSafeInteger(maxSatang)||maxSatang<1000||maxSatang>99999999)return null;
 return {tenantId,accountId,maxSatang,key,hook,fingerprint:createHash("sha256").update(JSON.stringify([tenantId,accountId,key,hook])).digest("hex")};
}
const disabled=()=>new HttpsError("failed-precondition","STRIPE_LIVE_UNAVAILABLE");
async function actor(auth,merchant){
 if(!auth?.uid)throw new HttpsError("unauthenticated","Sign-in required");
 const row=(await getFirestore().collection("users").doc(auth.uid).get()).data();
 if(row?.active!==true||(merchant?!["owner","admin"].includes(row.role):row.role!=="super_admin"))throw new HttpsError("permission-denied","Role required");
 return row;
}
async function provider(cfg,path,{method="GET",form,idempotency}={}){
 const allowed=method==="GET"?path==="/v1/account"||path==="/v1/payment_method_configurations?limit=30"||
  /^\/v1\/(checkout\/sessions\/cs_live_[A-Za-z0-9]{8,240}|payment_intents\/pi_[A-Za-z0-9]{8,240}|events\/evt_[A-Za-z0-9]{8,240})$/.test(path):
  method==="POST"&&(path==="/v1/customers"||path==="/v1/checkout/sessions"||/^\/v1\/checkout\/sessions\/cs_live_[A-Za-z0-9]{8,240}\/expire$/.test(path));
 if(!allowed||!p.liveKey(cfg.key))throw Error("LIVE_PROVIDER_PATH_INVALID");
 const headers={Authorization:"Bearer "+cfg.key,"Stripe-Version":"2026-09-30.endive"};
 if(method==="POST")headers["Content-Type"]="application/x-www-form-urlencoded";
 if(idempotency)headers["Idempotency-Key"]=idempotency;
 const response=await fetch("https://api.stripe.com"+path,{method,headers,body:method==="POST"?form||new URLSearchParams():undefined,redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!response.ok){console.warn("Stripe Live provider rejected",{status:response.status});throw Error("LIVE_PROVIDER_UNCONFIRMED");}
 return response.json();
}
async function account(cfg,methods=false){
 const a=await provider(cfg,"/v1/account");
 if(a.id!==cfg.accountId||a.country!=="TH"||a.charges_enabled!==true||a.livemode===false)throw Error("LIVE_ACCOUNT_MISMATCH");
 if(methods&&!require("./stripe-wallet-sandbox-policy").promptPayEnabled(await provider(cfg,"/v1/payment_method_configurations?limit=30")))throw Error("LIVE_PROMPTPAY_UNAVAILABLE");
}
const control=db=>db.collection("stripeWalletLiveControl").doc("webhook");
const gate=async(db,cfg)=>!!cfg&&(await control(db).get()).data()?.fingerprint===cfg.fingerprint;
const enabled=()=>process.env.PENGUIN_STRIPE_WALLET_LIVE_CHECKOUT_ENABLED==="1";
async function merchantContext(request){
 const cfg=config(),u=await actor(request.auth,true);
 if(!cfg||u.tenantId!==cfg.tenantId)throw disabled();
 return {cfg,db:getFirestore(),tenantId:u.tenantId};
}
function idempotency(a,kind){return "penguin-live-"+kind+"-v1-"+a.tenantId+"-"+a.referenceId;}
function customerForm(a){
 const f=billing.customerForm(a);
 f.set("metadata[purpose]",p.PURPOSE);
 return f;
}
function checkoutForm(a,c){
 const profile=a.merchantProfile,address=billing.billingAddress(a);
 if(!/^cus_[A-Za-z0-9]{8,240}$/.test(c?.id||"")||c.livemode!==true||c.email!==profile.email||c.name!==profile.name||c.phone!==profile.phone||
  !Object.entries(address).every(([k,v])=>c.address?.[k]===v)||c.metadata?.purpose!==p.PURPOSE||
  c.metadata?.tenantId!==a.tenantId||c.metadata?.referenceId!==a.referenceId)throw Error("LIVE_CUSTOMER_MISMATCH");
 const f=new URLSearchParams({mode:"payment","allowed_payment_method_types[0]":"promptpay","line_items[0][price_data][currency]":"thb",
 "line_items[0][price_data][unit_amount]":String(a.amountSatang),"line_items[0][price_data][product_data][name]":"PENGUIN Lalamove Wallet credit",
 "line_items[0][quantity]":"1",customer:c.id,billing_address_collection:"required","phone_number_collection[enabled]":"true",
 "customer_update[address]":"auto","payment_intent_data[description]":Array.from(profile.name+" · "+profile.address).slice(0,500).join(""),
 success_url:"https://penguin-food.web.app/admin?lalamove_stripe_live_return="+a.referenceId,
 cancel_url:"https://penguin-food.web.app/admin?lalamove_stripe_live_cancel="+a.referenceId});
 for(const [k,v] of Object.entries({tenantId:a.tenantId,referenceId:a.referenceId,purpose:p.PURPOSE})){
  f.set("metadata["+k+"]",v);f.set("payment_intent_data[metadata]["+k+"]",v);
 }
 return f;
}
async function reconcile(db,cfg,a,session){
 if(!p.validSession(a,session))throw Error("LIVE_SESSION_MISMATCH");
 if(session.status==="complete"&&session.payment_status==="paid"){
  if(!p.INTENT.test(session.payment_intent||""))throw Error("LIVE_INTENT_INVALID");
  const intent=await provider(cfg,"/v1/payment_intents/"+session.payment_intent);
  return ledger.settle({db,tenantId:a.tenantId,referenceId:a.referenceId,accountId:cfg.accountId,session,intent});
 }
 if(session.status==="expired"&&session.payment_status==="unpaid")return ledger.expire({db,attempt:a,session});
 return a;
}
function map(error){
 if(error instanceof HttpsError)return error;
 const reason=/^(LIVE|SANDBOX)_[A-Z0-9_]{1,80}$/.test(error?.message||"")?error.message:"LIVE_OPERATION_UNCONFIRMED";
 return new HttpsError("failed-precondition",reason);
}
exports.getPlatformStripeWalletLiveStatus=onCall(options,async request=>{
 await actor(request.auth,false);const cfg=config(),db=getFirestore();
 let accountVerified=false;
 if(cfg&&request.data?.verify===true){try{await account(cfg,true);accountVerified=true;}catch{}}
 const webhookReady=await gate(db,cfg);
 return {ok:true,mode:"live",configured:!!cfg,accountVerified,webhookReady,checkoutEnabled:webhookReady&&enabled(),maxSatang:cfg?.maxSatang??null};
});
exports.getOwnStripeWalletLive=onCall(options,async request=>{
 const cfg=config(),u=await actor(request.auth,true);
 if(!cfg||u.tenantId!==cfg.tenantId)return {ok:true,mode:"live",available:false,balanceSatang:null,pendingCheckout:null,items:[]};
 const db=getFirestore(),t=db.collection("tenants").doc(u.tenantId),root=db.collection("stripeWalletLiveTenants").doc(u.tenantId);
 const [tenant,l,w,controlRow,history,ready]=await Promise.all([t.get(),t.collection("settings").doc("lalamove").get(),t.collection("settings").doc("lalamoveWallet").get(),root.get(),root.collection("attempts").orderBy("createdAtMs","desc").limit(50).get(),gate(db,cfg)]);
 const ref=controlRow.data()?.pendingReference,pending=ref?await root.collection("attempts").doc(ref).get():null;
 if(ref&&!pending?.exists)throw disabled();
 return {ok:true,mode:"live",available:enabled()&&ready&&tenant.data()?.active===true&&l.data()?.accountMode==="fod_central"&&l.data()?.fodCentralApproved===true,
  balanceSatang:p.balanceMinor(w.exists?w.data()?.balance:0),maxSatang:cfg.maxSatang,pendingCheckout:ledger.publicAttempt(pending?.data()),items:history.docs.map(d=>ledger.publicAttempt(d.data()))};
});
exports.createStripeWalletLiveCheckout=onCall(options,async request=>{
 const {cfg,db,tenantId}=await merchantContext(request);
 if(!enabled()||!await gate(db,cfg))throw disabled();
 try{
  const a=await ledger.reserve({db,tenantId,referenceId:request.data?.referenceId,amount:request.data?.amount,uid:request.auth.uid,accountId:cfg.accountId,maxSatang:cfg.maxSatang});
  if(a.status!=="created")return {ok:true,item:ledger.publicAttempt(a)};
  await account(cfg,true);
  const customer=await provider(cfg,"/v1/customers",{method:"POST",form:customerForm(a),idempotency:idempotency(a,"customer")});
  const session=await provider(cfg,"/v1/checkout/sessions",{method:"POST",form:checkoutForm(a,customer),idempotency:idempotency(a,"checkout")});
  return {ok:true,item:ledger.publicAttempt(await ledger.attach({db,attempt:a,session}))};
 }catch(error){throw map(error);}
});
async function inspect(request,expire=false){
 const {cfg,db,tenantId}=await merchantContext(request);
 try{
  const ref=request.data?.referenceId,a=(await ledger.refs(db,tenantId,ref).attempt.get()).data();
  if(!ledger.bound(a,tenantId,ref,cfg.accountId))throw Error("LIVE_REFERENCE_INVALID");
  if(!a.sessionId||["verified","expired"].includes(a.status))return {ok:true,item:ledger.publicAttempt(a)};
  await account(cfg);
  let session=await provider(cfg,"/v1/checkout/sessions/"+a.sessionId);
  if(!p.validSession(a,session))throw Error("LIVE_SESSION_MISMATCH");
  if(expire&&session.status==="open")session=await provider(cfg,"/v1/checkout/sessions/"+a.sessionId+"/expire",{method:"POST",idempotency:idempotency(a,"expire")});
  const item=await reconcile(db,cfg,a,session);
  if(expire&&!["verified","expired"].includes(item.status))throw Error("LIVE_EXPIRY_UNCONFIRMED");
  return {ok:true,item:ledger.publicAttempt(item)};
 }catch(error){throw map(error);}
}
exports.checkStripeWalletLiveCheckout=onCall(options,request=>inspect(request));
exports.expireStripeWalletLiveCheckout=onCall(options,request=>inspect(request,true));
exports.stripeWalletLiveWebhook=onRequest(options,async(req,res)=>{
 const cfg=config();
 if(!cfg||req.method!=="POST")return res.status(404).send("Not available");
 if(!p.verifyWebhook(req.rawBody,req.get("stripe-signature"),cfg.hook))return res.status(400).send("Invalid signature");
 try{
  const e=JSON.parse(req.rawBody.toString("utf8"));
  if(e.livemode!==true||!/^evt_[A-Za-z0-9]{8,240}$/.test(e.id||"")||(e.account&&e.account!==cfg.accountId))return res.status(400).send("Invalid event");
  if(!types.has(e.type))return res.status(200).send("Ignored");
  await account(cfg);
  const trusted=await provider(cfg,"/v1/events/"+e.id),obj=trusted.data?.object;
  if(trusted.id!==e.id||trusted.type!==e.type||trusted.livemode!==true||obj?.id!==e.data?.object?.id||
   !p.SESSION.test(obj?.id||"")||(trusted.account&&trusted.account!==cfg.accountId))throw Error("LIVE_EVENT_MISMATCH");
  const db=getFirestore();
  if(obj.metadata?.purpose!==p.PURPOSE){
   // A genuine signed non-PENGUIN event verifies connectivity only.
   await control(db).set({fingerprint:cfg.fingerprint,verifiedAtMs:Date.now()});
   return res.status(200).send("Ignored unrelated payment");
  }
  const {tenantId,referenceId}=obj.metadata;
  if(tenantId!==cfg.tenantId||!p.UUID.test(referenceId||""))return res.status(400).send("Invalid reference");
  const a=(await ledger.refs(db,tenantId,referenceId).attempt.get()).data();
  if(!ledger.bound(a,tenantId,referenceId,cfg.accountId))throw Error("LIVE_REFERENCE_INVALID");
  await reconcile(db,cfg,a,await provider(cfg,"/v1/checkout/sessions/"+obj.id));
  await control(db).set({fingerprint:cfg.fingerprint,verifiedAtMs:Date.now()});
  return res.status(200).send("Accepted");
 }catch{return res.status(503).send("Verification pending");}
});
