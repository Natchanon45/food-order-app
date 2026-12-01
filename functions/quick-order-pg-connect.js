"use strict";
const P=require("./quick-order-payment-policy");
const bank=require("./payment-companion-policy");
const receiver=require("./platform-connect-receiver-policy");
const {FieldValue}=require("firebase-admin/firestore");
const enabled=env=>env.PENGUIN_QUICK_ORDER_PAYMENT_ENABLED==="1"&&env.PENGUIN_QUICK_ORDER_PROMPTPAY_ENABLED==="1";
function windowOf(d){
 return Number.isSafeInteger(d?.reservedAtMs)&&d.expiresAtMs-d.reservedAtMs===300000?
 {created:d.reservedAtMs,start:d.reservedAtMs,end:d.expiresAtMs}:null;
}
function candidates(drafts,notice,tenantId,now,timeMatch){
 return drafts.filter(({order:d})=>d.tenantId===tenantId&&d.method==="promptpay"&&d.amountSatang===notice.amountSatang&&timeMatch(notice,windowOf(d),now));
}
function pick({drafts,orders,notices,notice,store,link,tenantId,now,timeMatch,deliveryWindow}){
 const contenders=candidates(drafts,notice,tenantId,now,timeMatch);
 if(!contenders.length)return {blocked:false,selected:null};
 // The shared notice claim is deliberately reused across both payment channels.
 // A possible Delivery match blocks POS even when Delivery cannot auto-admit.
 const delivery=orders.some(({order:o})=>o.tenantId===tenantId&&o.orderType==="delivery"&&o.paymentMethod==="promptpay"&&
 o.status!=="cancelled"&&Math.round(Number(o.totalAmount)*100)===notice.amountSatang&&timeMatch(notice,deliveryWindow(o),now));
 if(delivery||contenders.length!==1)return {blocked:true,selected:null};
 const selected=contenders[0],d=selected.order,current=receiver.receiver(store,"tenant"),w=windowOf(d);
 let revision;try{revision=P.promptPayReceiver(store.data()).revision;}catch{return {blocked:true,selected:null};}
 if(d.state!=="awaiting"||d.reconciliationRequired||d.receiverRevision!==revision||
 !receiver.view(current,link).confirmed||!Number.isSafeInteger(link.confirmedMs)||link.confirmedMs>w.created||
 notice.receiverRevision!==link.revision||bank.sources[notice.source]!==current.bankCode||notice.receiverSuffix!=="X-"+current.accountLast4)
 return {blocked:true,selected:null};
 const matches=notices.filter(n=>n.amountSatang===d.amountSatang&&n.receiverRevision===link.revision&&n.receiverSuffix===notice.receiverSuffix&&bank.sources[n.source]===current.bankCode&&timeMatch(n,w,now));
 return {blocked:true,selected:matches.length===1&&matches[0].id===notice.id?selected:null};
}
function prepareClaim(tx,claim,selected,notice,now){
 const d=selected.order;
 return {kind:"quick_order",orderId:d.orderId,billNo:d.billNo,commit(){
  tx.create(claim.ref,{tenantId:d.tenantId,orderId:d.orderId,noticeId:notice.id,kind:"quick_order",createdAtMs:now});
  tx.update(selected.ref,{state:"observed",noticeId:notice.id,noticeEventId:notice.eventId,observedAtMs:now,updatedAt:FieldValue.serverTimestamp()});
 }};
}
module.exports={enabled,windowOf,candidates,pick,prepareClaim};
