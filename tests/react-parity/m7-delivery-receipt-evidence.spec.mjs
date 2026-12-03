import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const e=require("./m7-delivery-receipt-evidence");
const now=new Date("2026-12-03T03:00:00.000Z");
const order={tenantId:"fixture-shop",orderType:"delivery",paymentMethod:"cod",paymentStatus:"unpaid",status:"completed",totalAmount:230,subtotalAmount:200,deliveryFee:30};
const input={tenantId:order.tenantId,orderId:"fixture-order",order,rail:"cashier_cash",actorUid:"fixture-cashier",auditId:"cash-fixture",decidedAt:now.toISOString()};
test("receipt captures net goods, preserves exact amount and never claims bank signature",()=>{
 const receipt={...e.build(input),recordedAt:now};
 const paid={...order,paymentStatus:"paid",paidAt:now};
 const check=o=>e.inspect({tenantId:input.tenantId,orderId:input.orderId,receipt,order:o});
 assert.equal(receipt.snapshot.goodsCents,20000);assert.equal(receipt.bankAuthenticated,false);
 assert.equal(check(paid),"matched");
 assert.equal(check({...paid,subtotalAmount:199}),"order_changed");
 assert.equal(check({...paid,status:"cancelled"}),"order_changed");
 assert.equal(check({...paid,refundTotal:1}),"order_changed");
 assert.equal(check(null),"missing_order");
 assert.equal(e.inspect({tenantId:input.tenantId,orderId:input.orderId,receipt:{...receipt,rail:"cashier_pg_connect"},order:paid}),"invalid");
 assert.equal(e.build({...input,order:{...order,subtotalAmount:undefined}}).status,"review_required");
 assert.throws(()=>e.build({...input,tenantId:"foreign"}),/SCOPE/);
});
test("actual cashier callable writes one receipt in same transaction, retry and ordinary takeaway unchanged",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"}),db=getFirestore(app);
 try{
 const n=randomUUID(),tenantId="fixture-"+n,uid="owner-"+n,root=db.collection("tenants").doc(tenantId),orderId="cod-"+n;
 const fn=require("./operational-orders").cashierRecordCashReceipt;
 const cash={...order,tenantId,deliveryProvider:"self",deliveryCodAuthorized:true};
 await Promise.all([root.set({active:true}),db.collection("users").doc(uid).set({active:true,role:"owner",tenantId}),
 root.collection("orders").doc(orderId).set(cash),root.collection("orders").doc("takeaway-"+n).set({...cash,orderType:"takeaway",paymentMethod:"cash",status:"ready"})]);
 const request={auth:{uid,token:{email_verified:true}},data:{tenantId,kind:"order",orderIds:[orderId],operationId:randomUUID()}};
 const results=await Promise.all([fn.run(request),fn.run(request)]);
 assert.equal(results.filter(x=>x.alreadyRecorded===false).length,1);
 const ref=root.collection(e.COLLECTION).doc(orderId),snap=await ref.get(),paid=(await root.collection("orders").doc(orderId).get()).data();
 assert.equal(e.inspect({tenantId,orderId,receipt:snap.data(),order:paid}),"matched");
 assert.equal(snap.data().snapshot.goodsCents,20000);
 assert.equal((await root.collection(e.COLLECTION).get()).size,1);
 assert.equal((await root.collection("cashierActionAudit").get()).size,1);
 await fn.run({...request,data:{...request.data,operationId:randomUUID(),orderIds:["takeaway-"+n]}});
 assert.equal((await root.collection(e.COLLECTION).get()).size,1);
 await root.collection("orders").doc(orderId).update({subtotalAmount:100});
 const report=()=>db.runTransaction(async tx=>{
  const [a,b]=await Promise.all([tx.get(root.collection(e.COLLECTION)),tx.get(root.collection("orders"))]);
  return e.summarize({tenantId,receipts:a.docs.map(d=>({id:d.id,data:d.data()})),orders:b.docs.map(d=>({id:d.id,data:d.data()}))});
 },{readOnly:true});
 assert.equal((await report()).orderChanged,1);
 await root.collection("orders").doc(orderId).delete();
 assert.equal((await report()).missingOrder,1);
 assert.equal((await ref.get()).data().receiptDigest,snap.data().receiptDigest);
 }finally{await deleteApp(app);}
});
