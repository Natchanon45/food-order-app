"use strict";
// Read-only attribution to server-owned receipt/audit records. A mutable
// order paymentStatus is not evidence by itself. No bank authentication.
const {bangkokDateKey}=require("./billing-anniversary");
const {paidDeliverySale}=require("./hybrid-billing-orders");
const {isSelfDeliveryCodCash}=require("./cashier-safe-order-policy");
const SHA=/^[a-f0-9]{64}$/;
const LIMIT=100;
const canceled=new Set(["cancelled","canceled","voided","deleted","refunded"]);
const cents=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<0.00001?Math.round(n*100):null;
function epoch(v){
 if(v instanceof Date)return v.getTime();
 if(typeof v?.toMillis==="function")return v.toMillis();
 if(typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v)return Date.parse(v);
 return NaN;
}
const counts=()=>({paidRows:0,excludedBefore:0,excludedFuture:0,testStripe:0,cashAttested:0,bankAttested:0,legacyProviderRecorded:0,unattributed:0,invalid:0,financialReview:0});
function classify({tenantId,id,order:o,anchor,asOf,cash=[],cashTruncated=false,reconcile,late,legacy,legacyReview,stripe}){
 if(!o||o.orderType!=="delivery"||o.paymentStatus!=="paid"||canceled.has(String(o.status||"").toLowerCase()))return "ignore";
 if(o.tenantId!==tenantId)return "invalid";
 // Stripe Connect current writer is TEST only. Its private draft proves
 // test provenance, never a real merchant receipt.
 if(o.paymentMethod==="stripe_connect"&&o.stripeEnvironment==="test"){
  return stripe?.environment==="test"&&stripe.tenantId===tenantId&&stripe.orderId===id&&stripe.state==="paid"&&
   stripe.paymentIntentId===o.stripePaymentIntentId&&o.stripePaymentVerified===true&&stripe.amountSatang===cents(o.totalAmount)?"testStripe":"invalid";
 }
 const paid=epoch(o.paidAt);
 if(!Number.isFinite(paid))return "invalid";
 const day=bangkokDateKey(new Date(paid));
 if(day<anchor)return "excludedBefore";
 if(day>asOf)return "excludedFuture";
 if(o.financialReviewRequired===true||o.paymentReviewRequired===true||o.refundPending===true||
  [o.refundTotal,o.refundedAmount,o.refundAmount].some(v=>v!=null&&cents(v)!==0))return "financialReview";
 try{if(!paidDeliverySale({...o,paidAt:new Date(paid)}))return "invalid";}catch{return "invalid";}
 const amount=cents(o.totalAmount);
 if(amount===null||amount<=0)return "invalid";
 if(o.paymentMethod==="cod"&&o.cashierCashReceipt===true&&isSelfDeliveryCodCash(o)&&
  o.cashierCashReceivedBy===o.cashierCashConfirmedBy&&o.cashierCashReceivedAt===o.paidAt&&o.cashierCashConfirmedAt===o.paidAt&&
  !cashTruncated&&cash.length===1&&cash[0].tenantId===tenantId&&cash[0].kind==="order"&&cash[0].action==="cashier_cash_physically_received"&&
  cash[0].paymentEvidenceType==="cashier_manual_cash"&&cash[0].orderIds?.length===1&&cash[0].orderIds[0]===id&&
  cash[0].uid===o.cashierCashReceivedBy&&cash[0].amountSatang===amount&&Number.isFinite(epoch(cash[0].createdAt))&&
  Math.abs(epoch(cash[0].createdAt)-paid)<=60000)return "cashAttested";
 const bank=o.bankManualReview;
 if(o.paymentMethod==="promptpay"&&o.cashierManualBankReceiptAttested===true&&bank?.bankReceiptConfirmed===true){
  if(reconcile?.tenantId===tenantId&&reconcile.orderId===id&&reconcile.amountSatang===amount&&
   reconcile.status==="reconciled"&&reconcile.source==="cashier_confirmed_bank_receipt"&&reconcile.bankReceiptConfirmed===true&&
   reconcile.reviewedBy===bank.reviewedBy&&reconcile.reviewedAtUTC===bank.reviewedAtUTC&&
   SHA.test(reconcile.notificationId||"")&&reconcile.notificationId===bank.notificationId&&
   reconcile.notificationId===o.companionKitchenRelease?.notificationId&&Math.abs(epoch(reconcile.reviewedAtUTC)-paid)<=60000)return "bankAttested";
  if(late?.tenantId===tenantId&&late.orderId===id&&late.amountSatang===amount&&late.status==="approve"&&
   late.source==="cashier_signed_manual_bank_review"&&late.bankReceiptConfirmed===true&&late.paymentVerified===false&&
   late.reviewedByUid===bank.reviewedBy&&late.reviewedAtUTC===bank.reviewedAtUTC&&SHA.test(late.slipSha256||"")&&
   late.slipSha256===bank.slipSHA256&&Math.abs(epoch(late.reviewedAtUTC)-paid)<=60000)return "bankAttested";
 }
 // Historical provider witness is deliberately NOT new-rail certification.
 if(o.paymentMethod==="promptpay"&&legacy?.tenantId===tenantId&&legacy.orderId===id&&legacy.amountCents===amount&&
  ((legacy.status==="matched"&&legacy.provider==="slip2go"&&legacy.transRef&&o.slipVerificationProvider==="slip2go")||
   (legacyReview?.tenantId===tenantId&&legacyReview.orderId===id&&legacyReview.amountCents===amount&&legacyReview.reviewerRole==="super_admin"&&
    legacyReview.reviewedBy===o.paymentReviewedByUid)))return "legacyProviderRecorded";
 return "unattributed";
}
async function collectRows(tx,db,{tenantId,anchor,asOf,rows}){
 const out=counts(),daily=new Map(),root=db.collection("tenants").doc(tenantId);
 const relevant=rows.filter(({data:o})=>o?.orderType==="delivery"&&o.paymentStatus==="paid"&&!canceled.has(String(o.status||"").toLowerCase()));
 out.paidRows=relevant.length;
 // Avoid unbounded per-order joins. Historic correctly dated rows need no
 // join except explicit test Stripe rows, which are separately reported.
 const needs=relevant.filter(({data:o})=>{
  const ms=epoch(o.paidAt);return o.stripeEnvironment==="test"||!Number.isFinite(ms)||bangkokDateKey(new Date(ms))>=anchor&&bangkokDateKey(new Date(ms))<=asOf;
 });
 const needed=new Set(needs.map(r=>r.id));
 if(needs.length>LIMIT)return {report:{...out,historyTruncated:true,sourceCertified:false,canIssueRealInvoice:false},dailyGoods:null};
 for(const {id,data:order} of relevant){
  let evidence={};
  if(needed.has(id)){
   const refs=[root.collection("cashierPgConnectReconciliations").doc(id),root.collection("cashierLateSlipRejectionAudit").doc(id),
    root.collection("deliverySlipChecks").doc(id),root.collection("deliverySlipManualReviewAudit").doc(id),
    db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+id)];
   const [r,l,v,m,s,cash]=await Promise.all([...refs.map(ref=>tx.get(ref)),tx.get(root.collection("cashierActionAudit").where("orderIds","array-contains",id).limit(3))]);
   evidence={reconcile:r.data(),late:l.data(),legacy:v.data(),legacyReview:m.data(),stripe:s.data(),cashTruncated:cash.size>=3,cash:cash.docs.map(d=>d.data()).filter(d=>d.action==="cashier_cash_physically_received")};
  }
  const category=classify({tenantId,id,order,anchor,asOf,...evidence});
  if(category!=="ignore")out[category]++;
  if(["cashAttested","bankAttested"].includes(category)){
   const sale=paidDeliverySale({...order,paidAt:new Date(epoch(order.paidAt))});
   const sum=(daily.get(sale.date)||0)+Math.round(sale.amount*100);
   if(!Number.isSafeInteger(sum)||sum<0)throw Error("M7_SALES_OVERFLOW");
   daily.set(sale.date,sum);
  }
 }
 const report={...out,historyTruncated:false,sourceCertified:false,canIssueRealInvoice:false};
 const blocked=["invalid","unattributed","financialReview","legacyProviderRecorded"].some(k=>out[k]>0);
 return {report,dailyGoods:blocked?null:[...daily].sort(([a],[b])=>a.localeCompare(b)).map(([date,goodsCents])=>({date,goodsCents}))};
}
async function inspectRows(tx,db,input){return (await collectRows(tx,db,input)).report;}
module.exports={classify,inspectRows,collectRows,LIMIT};
