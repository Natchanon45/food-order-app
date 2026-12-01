"use strict";
const {createHash}=require("node:crypto");
const {onCall,onRequest,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const {defineSecret}=require("firebase-functions/params");
const S=require("./quick-order-payment-store"),P=require("./quick-order-payment-policy"),Stripe=require("./quick-order-stripe-provider");
const keySecret=defineSecret("PENGUIN_STRIPE_WALLET_TEST_KEY");
const hookSecret=defineSecret("PENGUIN_STRIPE_CONNECT_DELIVERY_TEST_WEBHOOK");
const DISPLAY=/^quick-order-[A-Za-z0-9_-]{1,128}$/;
const ID=/^[A-Za-z0-9_-]{8,128}$/;
const gate=(tenantId,env)=>env.GCLOUD_PROJECT==="chat-45754"&&env.PENGUIN_QUICK_ORDER_PAYMENT_ENABLED==="1"&&env.PENGUIN_PG_CONNECT_TEST_TENANT_ID===tenantId&&env.PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID===tenantId&&!env.FIRESTORE_EMULATOR_HOST&&env.FUNCTIONS_EMULATOR!=="true";
async function presentation(db,d,ctx){
 if(!d)return null;
 const r=S.refs(db,d.tenantId,d.displayId,d.orderId);
 const store=(await r.store.get()).data();
 let receiverRevision="";
 if(d.method==="promptpay"){
  try{
   const [storeSnap,pair]=await Promise.all([r.store.get(),db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(d.tenantId).get()]);
   const R=require("./platform-connect-receiver-policy");
   if(R.view(R.receiver(storeSnap,"tenant"),pair.data()?.receiverBinding).confirmed)receiverRevision=P.promptPayReceiver(storeSnap.data()).revision;
  }catch{}
 }
 const view=P.paymentPresentation(d,{tenantId:ctx.tenantId,displayId:d.displayId,receiverRevision,stripeReady:d.environment==="test"});
 return {...view,items:d.priced.items.map(i=>({id:i.menuId,name:i.name,qty:i.qty,total:i.price*i.qty})),
  ...(view.payable&&d.method==="promptpay"?{recipientId:d.recipientId,recipientName:d.recipientName}:{}),
  ...(view.payable&&d.method==="stripe_connect"&&/^[a-f0-9]{48}$/.test(d.linkToken||"")?{checkoutUrl:"https://asia-southeast1-chat-45754.cloudfunctions.net/openQuickOrderPayment?k="+d.linkToken}:{}),
  environment:d.environment||null,canCloseUnpaid:d.method==="promptpay"&&d.state==="awaiting"&&!d.noticeId&&!d.reconciliationRequired&&Date.now()>=d.expiresAtMs+60000,autoPrintClaimed:Boolean(d.autoPrintClaimedAt),noticeObserved:d.state==="observed",terminalVerified:d.terminalVerified===true};
}
async function handle(request,{db=getFirestore(),key,hook,env=process.env}={}){
 const data=request.data||{},uid=request.auth?.uid,tenantId=data.tenantId;
 if(!uid)throw new HttpsError("unauthenticated","POS_PAYMENT_AUTH_REQUIRED");
 if(!ID.test(tenantId||"")||!DISPLAY.test(data.displayId||""))throw new HttpsError("invalid-argument","POS_PAYMENT_REQUEST_INVALID");
 let ctx;
 try{ctx=S.context((await db.collection("users").doc(uid).get()).data(),tenantId,uid);}
 catch{throw new HttpsError("permission-denied","POS_PAYMENT_PERMISSION");}
 if(!gate(tenantId,env)){
  if(data.action==="status")return {enabled:false,methods:[],payment:null};
  throw new HttpsError("failed-precondition","POS_PAYMENT_NOT_ENABLED");
 }
 const methods=["stripe_connect",...(env.PENGUIN_QUICK_ORDER_PROMPTPAY_ENABLED==="1"?["promptpay"]:[])];
 const preference=P.selectedMethod((await S.refs(db,tenantId,data.displayId).store.get()).data());
 try{
  if(data.action==="start"){
   if(!data.order||JSON.stringify(data.order).length>50000)throw Error("POS_PAYMENT_REQUEST_INVALID");
   const body={...data.order,displayId:data.displayId};
   if(!methods.includes(body.paymentMethod))throw Error("POS_PAYMENT_METHOD_NOT_ENABLED");
   let account=null;
   if(body.paymentMethod==="stripe_connect"){
    if(!Stripe.configured(tenantId,key,hook,env))throw Error("POS_PAYMENT_STRIPE_UNAVAILABLE");
    try{account=await Stripe.readyAccount(db,tenantId,key);}catch{throw Error("POS_PAYMENT_STRIPE_UNAVAILABLE");}
   }
   let d=await S.reserve(db,ctx,body,{stripeAccount:account});
   if(d.method==="stripe_connect"&&d.state==="reserved")d=await Stripe.open(db,d,key);
   return {enabled:true,methods,preference,payment:await presentation(db,d,ctx)};
  }
  let d=await S.current(db,ctx,data.displayId);
  if(data.action==="status")return {enabled:true,methods,preference,payment:await presentation(db,d,ctx)};
  if(!d||data.orderId!==d.orderId)throw Error("POS_PAYMENT_REFERENCE_CONFLICT");
  if(data.action==="acknowledge"){
   await S.acknowledge(db,ctx,data.displayId,d.orderId);
  }else if(data.action==="cancelStripe"&&d.method==="stripe_connect"){
   await Stripe.cancel(db,d,key);
  }else if(data.action==="verifyStripe"&&d.method==="stripe_connect"){
   await Stripe.reconcile(db,d,key);
  }else if(data.action==="claimAutoPrint"){
   const printClaimed=await S.claimAutoPrint(db,ctx,data.displayId,d.orderId);
   return {enabled:true,methods,preference,printClaimed,payment:await presentation(db,await S.current(db,ctx,data.displayId),ctx)};
  }else if(data.action==="closePromptPayUnpaid"&&d.method==="promptpay"){
   if(data.confirmation!=="checked_actual_store_bank_account_no_receipt")throw Error("POS_PAYMENT_ATTESTATION_REQUIRED");
   await S.closePromptPayUnpaid(db,ctx,data.displayId,d.orderId);
  }else if(data.action==="confirmBankReceipt"&&d.method==="promptpay"){
   if(data.confirmation!=="checked_actual_store_bank_account"||d.state!=="observed"||data.amountSatang!==d.amountSatang)
    throw Error("POS_PAYMENT_ATTESTATION_REQUIRED");
   await S.finishPaid(db,d,{method:d.method,amountSatang:d.amountSatang,reference:d.noticeId,uid,verified:true});
  }else throw Error("POS_PAYMENT_REQUEST_INVALID");
  d=await S.current(db,ctx,data.displayId);
  return {enabled:true,methods,preference,payment:await presentation(db,d,ctx)};
 }catch(e){
  if(e instanceof HttpsError)throw e;
  const message=/^POS_[A-Z0-9_]{1,100}$/.test(e?.message||"")?e.message:"POS_PAYMENT_UNAVAILABLE";
  throw new HttpsError("failed-precondition",message);
 }
}
exports.quickOrderPayment=onCall({region:"asia-southeast1",cpu:"gcf_gen1",memory:"256MiB",timeoutSeconds:60,maxInstances:2,secrets:[keySecret,hookSecret]},request=>handle(request,{key:keySecret.value(),hook:hookSecret.value()}));
// Public capability opens the already-created TEST session only. It cannot
// create, modify or settle any payment and never accepts a redirect target.
async function resolveLink(db,key,now=Date.now()){
 if(typeof key!=="string"||!/^[a-f0-9]{48}$/.test(key))return "";
 const ref=db.collection("quickOrderPaymentLinks").doc(createHash("sha256").update(key).digest("hex"));
 return db.runTransaction(async tx=>{
  const link=(await tx.get(ref)).data();
  if(!link||!ID.test(link.tenantId||"")||!ID.test(link.orderId||"")||!DISPLAY.test(link.displayId||"")||link.expiresAtMs<=now)return "";
  const r=S.refs(db,link.tenantId,link.displayId,link.orderId);
  const [draft,reg]=await tx.getAll(r.draft,r.register),d=draft.data();
  if(reg.data()?.orderId!==link.orderId||d?.tenantId!==link.tenantId||d.orderId!==link.orderId||d.displayId!==link.displayId||
   d.method!=="stripe_connect"||d.environment!=="test"||d.state!=="checkout_open"||d.reconciliationRequired||
   d.linkToken!==key||d.expiresAtMs<=now)return "";
  return require("./stripe-connect-delivery-settlement").checkoutUrl(d.checkoutUrl);
 });
}
exports.openQuickOrderPayment=onRequest({region:"asia-southeast1",cpu:"gcf_gen1",memory:"256MiB",timeoutSeconds:15,maxInstances:2},async(req,res)=>{
 res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer");
 if(req.method!=="GET")return res.status(405).send("Method not allowed");
 try{
  const url=await resolveLink(getFirestore(),req.query.k);
  if(url)return res.redirect(302,url);
  return res.status(404).send("รายการชำระเงินไม่พร้อมใช้งาน กรุณาตรวจสอบที่หน้าร้าน");
 }catch{return res.status(503).send("กรุณาตรวจสอบสถานะที่หน้าร้าน");}
});
exports._test={gate,presentation,handle,resolveLink};
