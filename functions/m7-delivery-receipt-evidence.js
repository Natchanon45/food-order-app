"use strict";
// Server-only accounting evidence created in the original receipt transaction.
// A cashier attestation is NOT independent bank authentication. Never changes
// order state, balances, invoice status or legacy billing on its own.
const {digest:hash}=require("./m7-normalized-journal-store");
const {FieldValue}=require("firebase-admin/firestore");
const {bangkokDateKey}=require("./billing-anniversary");
const VERSION="penguin-delivery-receipt-v1";
const COLLECTION="m7DeliveryReceiptEvidence";
const TYPES={cashier_cash:"cash",cashier_pg_connect:"bank",cashier_late_qr:"bank"};
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const cents=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1e9&&Math.abs(v*100-Math.round(v*100))<0.00001?Math.round(v*100):null;
const refundKeys=["refundTotal","refundedAmount","refundAmount"];
function financialSnapshot(o){
 const totalCents=cents(o?.totalAmount),shippingCents=cents(o?.deliveryFee),subtotalCents=cents(o?.subtotalAmount);
 const refundCents=refundKeys.map(k=>o?.[k]==null?0:cents(o[k]));
 const valid=totalCents!==null&&totalCents>0&&shippingCents!==null&&shippingCents<=totalCents&&subtotalCents!==null&&
 refundCents.every(x=>x===0)&&o?.financialReviewRequired!==true&&o?.refundPending!==true;
 return {totalCents,shippingCents,subtotalCents,refundCents,goodsCents:valid?Math.min(subtotalCents,totalCents-shippingCents):null,
  financialReviewRequired:o?.financialReviewRequired===true,refundPending:o?.refundPending===true};
}
function build({tenantId,orderId,order,rail,actorUid,auditId,decidedAt}){
 if(order?.orderType!=="delivery"||order.tenantId!==tenantId||!ID.test(tenantId||"")||!ID.test(orderId||"")||
 !ID.test(actorUid||"")||!ID.test(auditId||"")||!Object.hasOwn(TYPES,rail)||typeof decidedAt!=="string"||
 !Number.isFinite(Date.parse(decidedAt))||new Date(decidedAt).toISOString()!==decidedAt)throw Error("M7_DELIVERY_RECEIPT_SCOPE");
 const method=rail==="cashier_cash"?"cod":"promptpay";
 if(order.paymentMethod!==method)throw Error("M7_DELIVERY_RECEIPT_RAIL");
 const snapshot=financialSnapshot(order);
 const payload={version:VERSION,tenantId,orderId,rail,actorUid,auditId,decidedAt,method,snapshot,
  status:snapshot.goodsCents===null?"review_required":"recorded",
  bankAuthenticated:false};
 return {...payload,receiptDigest:hash(payload)};
}
function append(tx,tenantRef,input){
 const data=build(input);
 if(tenantRef.id!==data.tenantId)throw Error("M7_DELIVERY_RECEIPT_SCOPE");
 tx.create(tenantRef.collection(COLLECTION).doc(data.orderId),{...data,recordedAt:FieldValue.serverTimestamp()});
 return data;
}
function epoch(v){return v instanceof Date?v.getTime():typeof v?.toMillis==="function"?v.toMillis():typeof v==="string"?Date.parse(v):NaN;}
function inspect({tenantId,orderId,receipt,order}){
 try{
  const {receiptDigest,recordedAt,...p}=receipt||{};
  if(p.version!==VERSION||p.tenantId!==tenantId||p.orderId!==orderId||!Object.hasOwn(TYPES,p.rail)||
   !ID.test(p.actorUid||"")||!ID.test(p.auditId||"")||p.bankAuthenticated!==false||!SHA.test(receiptDigest||"")||
   hash(p)!==receiptDigest||!Number.isFinite(epoch(recordedAt))||!Number.isFinite(epoch(p.decidedAt))||
   Math.abs(epoch(recordedAt)-epoch(p.decidedAt))>60000)return "invalid";
  if(p.status!=="recorded"||p.snapshot?.goodsCents===null)return "review_required";
  if(p.method!==(p.rail==="cashier_cash"?"cod":"promptpay")||
   !Number.isSafeInteger(p.snapshot?.goodsCents)||p.snapshot.goodsCents<0)return "invalid";
  if(!order)return "missing_order";
  if(order.tenantId!==tenantId||order.orderType!=="delivery"||order.paymentMethod!==p.method||order.paymentStatus!=="paid"||
   ["cancelled","canceled","voided","deleted","refunded"].includes(String(order.status||"").toLowerCase())||
   !Number.isFinite(epoch(order.paidAt))||Math.abs(epoch(order.paidAt)-epoch(recordedAt))>60000||
   bangkokDateKey(new Date(epoch(order.paidAt)))!==bangkokDateKey(new Date(epoch(recordedAt)))||
   hash(financialSnapshot(order))!==hash(p.snapshot))return "order_changed";
  return "matched";
 }catch{return "invalid";}
}
// Independent scan of receipts catches disappeared or cancelled orders that
// a paid-orders-only query would silently omit. Counts only leave server.
function summarize({tenantId,receipts,orders,limit=5000}){
 if(receipts.length>limit)return {historyTruncated:true,recorded:0,matched:0,invalid:0,reviewRequired:0,missingOrder:0,orderChanged:0,bankAuthenticated:false};
 const byId=new Map(orders.map(x=>[x.id,x.data]));
 const result={historyTruncated:false,recorded:receipts.length,matched:0,invalid:0,reviewRequired:0,missingOrder:0,orderChanged:0,bankAuthenticated:false};
 for(const {id,data} of receipts){
  const status=inspect({tenantId,orderId:id,receipt:data,order:byId.get(id)});
  result[({matched:"matched",invalid:"invalid",review_required:"reviewRequired",missing_order:"missingOrder",order_changed:"orderChanged"})[status]]++;
 }
 return result;
}
module.exports={COLLECTION,build,append,inspect,summarize};
