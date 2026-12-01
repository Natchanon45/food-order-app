"use strict";
const {FieldValue}=require("firebase-admin/firestore");
const p=require("./stripe-wallet-live-policy");
const {merchantProfile}=require("./stripe-wallet-sandbox-merchant");
const RETRY_MS=20*60*60*1000;
function refs(db,tenantId,referenceId){
 if(!p.TENANT.test(tenantId||"")||!p.UUID.test(referenceId||""))throw Error("LIVE_REFERENCE_INVALID");
 const root=db.collection("stripeWalletLiveTenants").doc(tenantId);
 const tenant=db.collection("tenants").doc(tenantId);
 return {root,tenant,attempt:root.collection("attempts").doc(referenceId),
  wallet:tenant.collection("settings").doc("lalamoveWallet"),
  topup:tenant.collection("lalamoveWalletTopups").doc(referenceId),
  ledger:tenant.collection("lalamoveWalletTransactions").doc("stripe-"+referenceId)};
}
function publicAttempt(row){
 if(!row)return null;
 return {referenceId:row.referenceId,amountSatang:row.amountSatang,status:row.status,
 createdAt:new Date(row.createdAtMs).toISOString(),checkoutUrl:row.status==="checkout_ready"?p.safeCheckoutURL(row.checkoutUrl):""};
}
function bound(row,tenantId,referenceId,accountId){
 return row?.mode==="live"&&row.tenantId===tenantId&&row.referenceId===referenceId&&row.accountId===accountId;
}
async function reserve({db,tenantId,referenceId,amount,uid,accountId,maxSatang,now=Date.now()}){
 const n=p.amountSatang(amount),r=refs(db,tenantId,referenceId);
 if(!Number.isSafeInteger(maxSatang)||n>maxSatang)throw Error("LIVE_AMOUNT_LIMIT");
 return db.runTransaction(async tx=>{
  const [u,t,l,s,w,a]=await Promise.all([tx.get(db.collection("users").doc(uid)),tx.get(r.tenant),
   tx.get(r.tenant.collection("settings").doc("lalamove")),tx.get(r.tenant.collection("settings").doc("store")),tx.get(r.root),tx.get(r.attempt)]);
  if(u.data()?.active!==true||u.data()?.tenantId!==tenantId||!["owner","admin"].includes(u.data()?.role)||
   t.data()?.active!==true||l.data()?.accountMode!=="fod_central"||l.data()?.fodCentralApproved!==true)throw Error("LIVE_PERMISSION_REQUIRED");
  const old=a.data(),pending=w.data()?.pendingReference;
  if(old){
   if(!bound(old,tenantId,referenceId,accountId)||old.amountSatang!==n)throw Error("LIVE_REFERENCE_CONFLICT");
   if(old.status==="created"&&(pending!==referenceId||now<old.createdAtMs||now-old.createdAtMs>RETRY_MS))throw Error("LIVE_REVIEW_REQUIRED");
   return old;
  }
  if(pending)throw Error("LIVE_PENDING_EXISTS");
  const row={tenantId,referenceId,accountId,mode:"live",amountSatang:n,status:"created",createdAtMs:now,createdBy:uid,
   checkoutRequestVersion:"endive-merchant-v3",merchantProfile:merchantProfile(t.data(),s.data())};
  tx.create(r.attempt,row);tx.set(r.root,{pendingReference:referenceId},{merge:true});return row;
 });
}
async function attach({db,attempt,session}){
 if(!p.validSession(attempt,session)||session.status!=="open"||!p.safeCheckoutURL(session.url))throw Error("LIVE_SESSION_INVALID");
 const r=refs(db,attempt.tenantId,attempt.referenceId);
 return db.runTransaction(async tx=>{
  const [w,a]=await Promise.all([tx.get(r.root),tx.get(r.attempt)]),old=a.data();
  if(!bound(old,attempt.tenantId,attempt.referenceId,attempt.accountId)||!p.validSession(old,session))throw Error("LIVE_SESSION_CONFLICT");
  if(old.status!=="created")return old;
  if(w.data()?.pendingReference!==attempt.referenceId)throw Error("LIVE_PENDING_CONFLICT");
  const patch={status:"checkout_ready",sessionId:session.id,checkoutUrl:p.safeCheckoutURL(session.url)};
  tx.update(r.attempt,patch);return {...old,...patch};
 });
}
async function settle({db,tenantId,referenceId,accountId,session,intent}){
 const r=refs(db,tenantId,referenceId);
 if(!p.INTENT.test(intent?.id||""))throw Error("LIVE_INTENT_INVALID");
 const claim=db.collection("stripeWalletLiveIntentClaims").doc(intent.id);
 return db.runTransaction(async tx=>{
  const [a,control,w,t,l,c]=await Promise.all([tx.get(r.attempt),tx.get(r.root),tx.get(r.wallet),tx.get(r.topup),tx.get(r.ledger),tx.get(claim)]);
  const old=a.data();
  if(!bound(old,tenantId,referenceId,accountId)||!p.verifiedPayment(old,session,intent,accountId))throw Error("LIVE_PROOF_INVALID");
  if(old.status==="verified"){
   if(c.data()?.referenceId!==referenceId||c.data()?.tenantId!==tenantId||t.data()?.walletTransactionId!==r.ledger.id||
    l.data()?.metadata?.stripeIntentId!==intent.id||l.data()?.amount!==old.amountSatang/100)throw Error("LIVE_LEDGER_CONFLICT");
   return old;
  }
  if(!["created","checkout_ready"].includes(old.status)||control.data()?.pendingReference!==referenceId||c.exists||t.exists||l.exists)throw Error("LIVE_LEDGER_CONFLICT");
  if(w.exists&&w.data()?.currency!=="THB")throw Error("LIVE_WALLET_CURRENCY_INVALID");
  const before=p.balanceMinor(w.exists?w.data()?.balance:0),after=before+old.amountSatang;
  if(!Number.isSafeInteger(after))throw Error("LIVE_BALANCE_INVALID");
  const amount=old.amountSatang/100,stamp=FieldValue.serverTimestamp();
  tx.create(claim,{tenantId,referenceId,accountId,mode:"live",sessionId:session.id,amountSatang:old.amountSatang,createdAt:stamp});
  tx.set(r.wallet,{balance:after/100,currency:"THB",updatedAt:stamp},{merge:true});
  tx.create(r.ledger,{type:"topup",direction:"credit",amount,balanceBefore:before/100,balanceAfter:after/100,currency:"THB",
   reference:"TOPUP:"+referenceId,note:"Stripe PromptPay",metadata:{topupId:referenceId,stripeIntentId:intent.id,stripeSessionId:session.id,verificationProvider:"stripe"},createdBy:"system:stripe",createdAt:stamp});
  tx.create(r.topup,{amount,currency:"THB",paymentChannel:"stripe_promptpay",status:"approved",verificationProvider:"stripe",verificationStatus:"matched",
   walletTransactionId:r.ledger.id,stripeIntentId:intent.id,reviewedBy:"system:stripe",reviewedAt:stamp,createdAt:stamp,updatedAt:stamp});
  const patch={status:"verified",sessionId:session.id,intentId:intent.id,checkoutUrl:""};
  tx.update(r.attempt,patch);tx.set(r.root,{pendingReference:null},{merge:true});return {...old,...patch};
 });
}
async function expire({db,attempt,session}){
 if(!p.validSession(attempt,session)||session.status!=="expired"||session.payment_status!=="unpaid")throw Error("LIVE_EXPIRY_UNCONFIRMED");
 const r=refs(db,attempt.tenantId,attempt.referenceId);
 return db.runTransaction(async tx=>{
  const [a,w]=await Promise.all([tx.get(r.attempt),tx.get(r.root)]),old=a.data();
  if(!bound(old,attempt.tenantId,attempt.referenceId,attempt.accountId)||!p.validSession(old,session))throw Error("LIVE_SESSION_CONFLICT");
  if(old.status==="expired")return old;
  if(!["created","checkout_ready"].includes(old.status)||w.data()?.pendingReference!==attempt.referenceId)throw Error("LIVE_EXPIRY_CONFLICT");
  const patch={status:"expired",sessionId:session.id,checkoutUrl:""};
  tx.update(r.attempt,patch);tx.set(r.root,{pendingReference:null},{merge:true});return {...old,...patch};
 });
}
module.exports={refs,publicAttempt,bound,reserve,attach,settle,expire};
