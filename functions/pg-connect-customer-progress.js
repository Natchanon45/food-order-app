"use strict";
// Port of the source customerQRNoticeObserved: a display-only hint.
// No payment, claim, wallet or kitchen mutation.
const qr=require("./payment-companion-qr-policy");
const bank=require("./payment-companion-policy");
const receiver=require("./platform-connect-receiver-policy");
const admission=require("./pg-connect-delivery-admission");
function eligible({order,store,meta,tenantId,now}){
 const w=admission.windowOf(order);
 const link=meta.receiverBinding;
 const current=receiver.receiver(store,"tenant");
 if(!w||now>=w.end||now<w.created||order.tenantId!==tenantId||
    order.orderType!=="delivery"||!["self","lalamove"].includes(order.deliveryProvider)||
    order.paymentMethod!=="promptpay"||order.paymentQrMode!=="confirmed_order_5m"||
    order.status!=="pending"||order.paymentStatus!=="pending_verification"||
    order.paymentSlipPath||order.companionKitchenRelease||
    !receiver.view(current,link).confirmed||!bank.receiver(store.data()).storePaymentReady||
    !Number.isSafeInteger(link.confirmedMs)||w.created<link.confirmedMs||
    qr.storeQrRevision(store)!==order.paymentQrReceiverRevision)return null;
 try{if(qr.payee(store.data())!==order.promptPayQRRecipientId)return null;}catch{return null;}
 return {w,link,current,devices:new Set((meta.devices||[]).filter(d=>d.enabled===true&&d.expiresMs>now).map(d=>d.id))};
}
function candidates({order,tenantId,now,context,notices}){
 if(!context)return [];
 let amount;try{amount=qr.satang(order.totalAmount);}catch{return [];}
 const {w,link,current,devices}=context;
 return notices.filter(n=>n.scope==="tenant"&&n.tenantId===tenantId&&
  n.verificationStatus==="unverified"&&n.paymentVerified===false&&
  bank.HEX.test(n.eventId||"")&&devices.has(n.deviceId)&&
  n.receiverRevision===link.revision&&n.amountSatang===amount&&
  bank.sources[n.source]===current.bankCode&&n.receiverSuffix==="X-"+current.accountLast4&&
  n.receivedMs>=link.confirmedMs&&n.observedMs>=link.confirmedMs&&
  n.observedMs>=w.created&&n.observedMs<=w.end&&n.receivedMs<=w.end&&
  n.receivedMs-n.observedMs<=60000&&admission.timeMatch(n,w,now));
}
function observed(notices){return notices.some(n=>n.timeBasis==="bank_display_time")||
 notices.filter(n=>n.timeBasis==="device_observed_only").length===1;}
async function read(db,{order,orderId,store,tenantId,now}){
 if(!admission.enabled(tenantId))return false;
 const root=db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(tenantId);
 const meta=(await root.get()).data()||{};
 const context=eligible({order,store,meta,tenantId,now});
 if(!context)return false;
 const rows=await root.collection("notices").where("receivedMs",">=",context.w.created)
  .orderBy("receivedMs","desc").limit(201).get();
 if(rows.size>200)return false;
 const possible=candidates({order,tenantId,now,context,notices:rows.docs.map(d=>d.data())});
 if(!possible.length)return false;
 const claims=await db.getAll(...possible.map(n=>root.collection("deliveryNoticeClaims").doc(n.eventId)));
 return observed(possible.filter((n,i)=>!claims[i].exists||
  (claims[i].data()?.tenantId===tenantId&&claims[i].data()?.orderId===orderId)));
}
module.exports={read,eligible,candidates,observed};
