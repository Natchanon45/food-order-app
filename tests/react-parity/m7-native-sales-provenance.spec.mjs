import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {classify,inspectRows,LIMIT}=require("./m7-native-sales-provenance");
const tenantId="fixture-sales-"+randomUUID(),paidAt="2026-12-03T03:00:00.000Z",id="fixture-delivery";
const order={tenantId,orderType:"delivery",paymentStatus:"paid",status:"paid",paidAt,totalAmount:230,subtotalAmount:200,deliveryFee:30};
const scope={tenantId,id,anchor:"2026-12-03",asOf:"2026-12-03"};
const cod={...order,paymentMethod:"cod",deliveryProvider:"self",deliveryCodAuthorized:true,cashierCashReceipt:true,
 cashierCashReceivedBy:"cashier",cashierCashConfirmedBy:"cashier",cashierCashReceivedAt:paidAt,cashierCashConfirmedAt:paidAt};
const cash={tenantId,uid:"cashier",kind:"order",orderIds:[id],amountSatang:23000,action:"cashier_cash_physically_received",paymentEvidenceType:"cashier_manual_cash",createdAt:new Date(paidAt)};
const noticeId="b".repeat(64),review={status:"reconciled",source:"cashier_confirmed_bank_receipt",bankReceiptConfirmed:true,reviewedBy:"cashier",reviewedAtUTC:paidAt,notificationId:noticeId};
const bank={...order,paymentMethod:"promptpay",cashierManualBankReceiptAttested:true,bankManualReview:review,companionKitchenRelease:{notificationId:noticeId}};
const reconcile={...review,tenantId,orderId:id,amountSatang:23000};
test("paid status alone never attests cash or bank; only linked immutable server audit supports classification",()=>{
 assert.equal(classify({...scope,order:cod,cash:[cash]}),"cashAttested");
 assert.equal(classify({...scope,order:cod,cash:[]}),"unattributed");
 assert.equal(classify({...scope,order:cod,cash:[cash],cashTruncated:true}),"unattributed");
 assert.equal(classify({...scope,order:{...cod,totalAmount:231},cash:[cash]}),"unattributed");
 assert.equal(classify({...scope,order:bank,reconcile}),"bankAttested");
 assert.equal(classify({...scope,order:bank,reconcile:{...reconcile,notificationId:"c".repeat(64)}}),"unattributed");
 assert.equal(classify({...scope,order:{...bank,refundTotal:10},reconcile}),"financialReview");
 assert.equal(classify({...scope,order:{...bank,tenantId:"other"},reconcile}),"invalid");
 assert.equal(classify({...scope,order:{...bank,paidAt:"2026-12-02T03:00:00.000Z"}}),"excludedBefore");
 assert.equal(classify({...scope,order:{...bank,paidAt:null}}),"invalid");
});
test("Stripe TEST with matching private draft is excluded from real revenue; forged test flag not trusted",()=>{
 const stripeOrder={...order,paymentMethod:"stripe_connect",stripeEnvironment:"test",stripePaymentVerified:true,stripePaymentIntentId:"pi_fixture"};
 const stripe={environment:"test",tenantId,orderId:id,state:"paid",paymentIntentId:"pi_fixture",amountSatang:23000};
 assert.equal(classify({...scope,order:stripeOrder,stripe}),"testStripe");
 assert.equal(classify({...scope,order:stripeOrder}),"invalid");
 assert.equal(classify({...scope,order:{...stripeOrder,stripeEnvironment:"live"},stripe}),"unattributed");
});
test("actual Firestore reads linked cash, PG review and TEST draft, with bounded no-write attribution",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"sales"),db=getFirestore(app);
 try{
 const root=db.collection("tenants").doc(tenantId),stripeId="stripe-fixture",bankId="bank-fixture";
 const stripeOrder={...order,paymentMethod:"stripe_connect",stripeEnvironment:"test",stripePaymentVerified:true,stripePaymentIntentId:"pi_fixture"};
 await Promise.all([
  root.collection("orders").doc(id).set(cod),root.collection("cashierActionAudit").doc("cash-fixture").set(cash),
  root.collection("orders").doc(bankId).set(bank),root.collection("cashierPgConnectReconciliations").doc(bankId).set({...reconcile,orderId:bankId}),
  root.collection("orders").doc(stripeId).set(stripeOrder),db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+stripeId).set({environment:"test",tenantId,orderId:stripeId,state:"paid",paymentIntentId:"pi_fixture",amountSatang:23000}),
  root.collection("orders").doc("unlinked").set(order),
 ]);
 const before=(await root.collection("orders").doc(id).get()).updateTime;
 const report=await db.runTransaction(async tx=>{
  const rows=(await tx.get(root.collection("orders"))).docs.map(d=>({id:d.id,data:d.data()}));
  return inspectRows(tx,db,{...scope,rows});
 },{readOnly:true});
 assert.equal(report.paidRows,4);assert.equal(report.cashAttested,1);assert.equal(report.bankAttested,1);assert.equal(report.testStripe,1);assert.equal(report.unattributed,1);
 assert.equal(report.canIssueRealInvoice,false);assert.equal(report.sourceCertified,false);
 assert.ok(!JSON.stringify(report).includes(noticeId));
 assert.equal((await root.collection("orders").doc(id).get()).updateTime.isEqual(before),true);
 const overflow=await db.runTransaction(tx=>inspectRows(tx,db,{...scope,rows:Array.from({length:LIMIT+1},(_,i)=>({id:"fixture-"+i,data:order}))}),{readOnly:true});
 assert.equal(overflow.historyTruncated,true);
 }finally{await deleteApp(app);}
});
