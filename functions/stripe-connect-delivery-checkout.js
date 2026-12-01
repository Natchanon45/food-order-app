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
async function provider(path,{key,account,body,requestId}){
 if(!safeKey(key)||!/^acct_[A-Za-z0-9]{8,240}$/.test(account))throw Error("CONNECT_PROVIDER_INVALID");
 const r=await fetch("https://api.stripe.com"+path,{method:body?"POST":"GET",redirect:"error",
  headers:{Authorization:"Bearer "+key,"Stripe-Account":account,...(body?{"Content-Type":"application/x-www-form-urlencoded"}:{}),...(requestId?{"Idempotency-Key":requestId}:{})},
  ...(body?{body:body.toString()}:{}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("CONNECT_PROVIDER_UNAVAILABLE");
 return r.json();
}
async function availability(request,{db=getFirestore(),key,hook,env=process.env}={}){
 const tenantId=request.data?.tenantId;
 const no={available:false,ready:false,environment:"sandbox",livePaymentsEnabled:false};
 if(!envReady(env,key,hook)||tenantId!==env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID)return no;
 const tenant=db.collection("tenants").doc(tenantId);
 const [t,s,a,c,pub,priv,platform]=await db.getAll(tenant,tenant.collection("settings").doc("store"),db.collection("stripeConnectDeliveryAccounts").doc(tenantId),db.collection("stripeConnectDeliveryControl").doc("sandbox"),tenant.collection("settings").doc("lalamove"),tenant.collection("privateSettings").doc("lalamove"),db.collection("platformPrivateSettings").doc("lalamove"));
 const row=t.data()||{},store=s.data()||{};
 const ready=row.active===true&&["both","restaurant_cafe"].includes(row.businessType||"both")&&
 !row.operationalSuspended&&!row.revenueShareSuspended&&!row.hybridBillingSuspended&&
 !["expired","suspended"].includes(String(row.subscriptionStatus||"").toLowerCase())&&row.status!=="suspended"&&
 P.sandboxCourier(pub.data(),priv.data(),platform.data())&&P.accountReady(a.data())&&P.listenerReady(c.data(),tenantId);
 return {...no,ready,available:ready&&store.deliveryProvider==="lalamove"&&store.deliveryStripeEnabled===true&&require("./delivery-opening-hours").getDeliveryOpeningStatus(store,new Date()).open};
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
 if(!P.accountReady(current))fail("failed-precondition","CONNECT_PROVIDER_ACCOUNT_REQUIRES_REVIEW");
 const {record,token}=await P.reserve(db,{tenantId,orderId,slug,order});
 if(record.accountId!==current.accountId)fail("failed-precondition","CONNECT_ACCOUNT_CHANGED");
 const ref=db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+orderId);
 try{
  // Stripe test account header routes the charge to the merchant. No
  // application fee, transfer, platform balance, wallet credit or payout.
  const s=await call("/v1/checkout/sessions",{key,account:record.accountId,
   body:P.checkoutBody(record,record.reservedAtMs),requestId:"penguin-connect-delivery-"+record.paymentId});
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
 }catch{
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
exports._test={checkout,webhook,envReady,availability,customerStatus};
