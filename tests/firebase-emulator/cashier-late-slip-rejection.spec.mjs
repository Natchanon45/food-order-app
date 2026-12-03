import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID,createHash} from "node:crypto";
import {initializeApp as clientApp,deleteApp as deleteClient} from "firebase/app";
import {getAuth as clientAuth,connectAuthEmulator,signInWithEmailAndPassword} from "firebase/auth";
import {getFirestore as clientDb,connectFirestoreEmulator,doc,updateDoc,setDoc,deleteDoc} from "firebase/firestore";
const project="demo-penguin-hybrid";
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8389"||
 process.env.FIREBASE_AUTH_EMULATOR_HOST!=="127.0.0.1:9399")throw Error("LOCAL_DEMO_ONLY");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {getAuth}=require("firebase-admin/auth");
const {reject,approve,input,eligible}=require("./cashier-late-slip-rejection").__test;
const {storeQrRevision}=require("./payment-companion-qr-policy");
const id=randomUUID().slice(0,12),tenantId="late-slip-"+id,uid="cashier-"+id;
const app=initializeApp({projectId:project},"late-slip-"+id),db=getFirestore(app);
const tenant=db.collection("tenants").doc(tenantId);
const hashFor=id=>createHash("sha256").update("synthetic fixture "+id).digest("hex");
const request=(orderId,actor=uid,extra={})=>({auth:{uid:actor,token:{email_verified:true}},data:{orderId,reason:"Original bank receipt not confirmed",...extra}});
const options={allowedTenant:tenantId,readHash:async(path,t,id)=>hashFor(id)};
async function fixture(id,patch={},auditPatch={}){
 const orderId="order-"+id+"-"+randomUUID().slice(0,8);
 const ref=tenant.collection("orders").doc(orderId),audit=tenant.collection("paymentCompanionLateSlipAudit").doc(orderId);
 const hash=hashFor(orderId),path="tenants/"+tenantId+"/payment-slips/"+orderId+"/original.png";
 const order={tenantId,orderType:"delivery",deliveryProvider:"lalamove",status:"pending",
 paymentStatus:"pending_verification",paymentMethod:"promptpay",paymentQrMode:"confirmed_order_5m",
 paymentQrSlipFallbackStatus:"submitted",paymentReviewRequired:true,slipCheckStatus:"manual_review",
 paymentQrReceiverRevision:"a".repeat(64),paymentSlipPath:path,totalAmount:429,subtotalAmount:400,deliveryFee:29,
 items:[{name:"fixture",price:400,qty:1}],...patch};
 await Promise.all([ref.set(order),audit.set({tenantId,orderId,slipPath:path,slipSha256:hash,
 reason:"expired",verification:"unverified",paymentVerified:false,kitchenReleased:false,...auditPatch}),
 db.collection("paymentCompanionSlipHashes").doc(hash).set({tenantId,orderId})]);
 return {orderId,ref,audit,hash,order};
}
test("signed cashier rejection is atomic, one audit, never paid/refunded, retry idempotent",async t=>{
 t.after(()=>deleteApp(app));
 await tenant.set({active:true,businessType:"restaurant_cafe"});
 await db.collection("users").doc(uid).set({active:true,tenantId,role:"cashier",emailVerificationRequired:true});
 const a=await fixture("valid");
 const results=await Promise.all([reject(db,request(a.orderId),options),reject(db,request(a.orderId),options)]);
 assert.equal(results.filter(r=>r.alreadyRejected===false).length,1);
 assert.equal(results.filter(r=>r.alreadyRejected===true).length,1);
 const saved=(await a.ref.get()).data();
 assert.equal(saved.status,"cancelled");assert.equal(saved.paymentStatus,"pending_verification");
 assert.equal(saved.cancellationSource,"cashier");assert.equal(saved.financialReviewRequired,true);
 assert.equal(saved.totalAmount,429);assert.equal(saved.deliveryFee,29);
 assert.deepEqual(saved.items,a.order.items);
 assert.equal(saved.paidAt,undefined);assert.equal(saved.kitchenReleasedAt,undefined);
 assert.equal(saved.reason,undefined);assert.equal(saved.reviewedByUid,undefined);
 const audit=(await tenant.collection("cashierLateSlipRejectionAudit").doc(a.orderId).get()).data();
 assert.equal(audit.reviewedByUid,uid);assert.equal(audit.reviewedByRole,"cashier");assert.equal(audit.amountSatang,42900);
 assert.equal(audit.refundRecorded,false);assert.equal(audit.paymentVerified,false);
 assert.equal((await tenant.collection("cashierLateSlipRejectionAudit").get()).size,1);
 assert.equal((await db.collection("paymentCompanionSlipHashes").doc(a.hash).get()).exists,true);
 const b=await fixture("guard");
 for(const patch of [{status:"paid"},{paymentStatus:"paid"},{companionKitchenRelease:{status:"admitted_unverified"}},
 {lalamoveDispatchReservation:{id:"reservation"}},{lalamoveDispatchAttemptState:"confirmation_unknown",lalamoveOrderStatus:"CANCELLED"},
 {kitchenReleasedAt:"now"},{bankTransferReviewFlow:"notification_first"}]){
  await b.ref.set({...b.order,...patch});
  await assert.rejects(reject(db,request(b.orderId),options),/CASHIER_REJECT_NOT_ELIGIBLE/);
 }
 await b.ref.set(b.order);
 await assert.rejects(reject(db,request(b.orderId),{...options,readHash:async()=>"b".repeat(64)}),/ORIGINAL_UNCONFIRMED/);
 await b.audit.update({reason:"receiver_changed"});
 await assert.rejects(reject(db,request(b.orderId),options),/ORIGINAL_UNCONFIRMED/);
 await b.audit.update({reason:"expired"});
 await db.collection("financeSlipClaims").doc("file_"+b.hash).set({channel:"wallet_topup"});
 await assert.rejects(reject(db,request(b.orderId),options),/ALREADY_CLAIMED/);
 await db.collection("financeSlipClaims").doc("file_"+b.hash).delete();
 await tenant.collection("deliverySlipChecks").doc(b.orderId).set({status:"matched"});
 await assert.rejects(reject(db,request(b.orderId),options),/NOT_ELIGIBLE/);
 await tenant.collection("deliverySlipChecks").doc(b.orderId).delete();
 const foreign="foreign-"+id;await db.collection("users").doc(foreign).set({active:true,tenantId:"foreign-"+id,role:"cashier"});
 await assert.rejects(reject(db,request(b.orderId,foreign),options),/PILOT_DISABLED/);
 await db.collection("users").doc(uid).update({role:"kitchen"});
 await assert.rejects(reject(db,request(b.orderId),options),/PERMISSION_REQUIRED/);
 await db.collection("users").doc(uid).update({role:"cashier"});
 await assert.rejects(reject(db,{...request(b.orderId),auth:{uid,token:{email_verified:false}}},options),/PERMISSION_REQUIRED/);
 await assert.rejects(reject(db,request(b.orderId,uid,{tenantId}),options),/INPUT_INVALID/);
 await assert.rejects(reject(db,request(b.orderId,uid,{reason:"no"}),options),/REASON_REQUIRED/);
 assert.equal((await b.ref.get()).data().status,"pending");
 // Public QR approval works without the legacy pilot flag. Only an explicit
 // signed bank receipt attestation can transition the original bill to paid.
 const store=tenant.collection("settings").doc("store");
 await store.set({promptPayId:"0812345678",promptPayName:"Fixture",deliveryPromptPayEnabled:true});
 const rev=storeQrRevision(await store.get());
 const c=await fixture("approve",{paymentQrReceiverRevision:rev,promptPayQRRecipientId:"0812345678"});
 const approval={auth:{uid,token:{email_verified:true}},data:{orderId:c.orderId,bankReceiptConfirmed:true}};
 const publicOptions={...options,allowedTenant:""};
 await assert.rejects(approve(db,{...approval,data:{...approval.data,bankReceiptConfirmed:false}},publicOptions),/ATTESTATION_REQUIRED/);
 await db.collection("financeSlipClaims").doc("file_"+c.hash).set({channel:"wallet_topup"});
 await assert.rejects(approve(db,approval,publicOptions),/ALREADY_CLAIMED/);
 await db.collection("financeSlipClaims").doc("file_"+c.hash).delete();
 const approved=await Promise.all([approve(db,approval,publicOptions),approve(db,approval,publicOptions)]);
 assert.equal(approved.filter(r=>r.alreadyApproved===false).length,1);
 assert.equal(approved.filter(r=>r.alreadyApproved===true).length,1);
 const paid=(await c.ref.get()).data();
 assert.equal(paid.paymentStatus,"paid");assert.equal(paid.slipCheckStatus,"manual_approved");
 assert.equal(paid.cashierManualBankReceiptAttested,true);assert.equal(paid.paymentReviewRequired,false);
 assert.ok(paid.kitchenReleasedAt);assert.equal(paid.totalAmount,c.order.totalAmount);
 const evidence=(await tenant.collection("m7DeliveryReceiptEvidence").doc(c.orderId).get()).data();
 assert.equal(evidence.snapshot.goodsCents,40000);assert.equal(evidence.rail,"cashier_late_qr");assert.equal(evidence.bankAuthenticated,false);
 assert.equal((await tenant.collection("m7DeliveryReceiptEvidence").get()).size,1);

 await assert.rejects(reject(db,request(c.orderId),publicOptions),/CONFLICT/);
 const d=await fixture("changed-receiver",{paymentQrReceiverRevision:rev,promptPayQRRecipientId:"0812345678"});
 await store.update({promptPayId:"0898765432"});
 await assert.rejects(approve(db,{...approval,data:{...approval.data,orderId:d.orderId}},publicOptions),/PILOT_DISABLED|RECEIVER_CHANGED/);
 assert.equal((await d.ref.get()).data().paymentStatus,"pending_verification");
 // Real signed Firebase Rules: no browser may forge rejection state or audit,
 // or delete the preserved order. Ordinary non-QR status writes are unchanged.
 const password="OnlyDemo123456!",email=uid+"@example.test";
 await getAuth(app).createUser({uid,email,password,emailVerified:true});
 const client=clientApp({apiKey:"fake",projectId:project,authDomain:project+".firebaseapp.com"},"rules-"+id);
 try{
  const auth=clientAuth(client);connectAuthEmulator(auth,"http://127.0.0.1:9399",{disableWarnings:true});
  const fs=clientDb(client);connectFirestoreEmulator(fs,"127.0.0.1",8389);
  await signInWithEmailAndPassword(auth,email,password);
  const row=doc(fs,"tenants",tenantId,"orders",b.orderId);
  for(const patch of [{status:"cancelled"},{financialReviewRequired:true},{cancellationSource:"cashier"},{paymentStatus:"paid"}])
   await assert.rejects(updateDoc(row,patch),e=>e.code==="permission-denied");
  await assert.rejects(setDoc(doc(fs,"tenants",tenantId,"cashierLateSlipRejectionAudit",b.orderId),{status:"reject"}),e=>e.code==="permission-denied");
  await assert.rejects(setDoc(doc(fs,"tenants",tenantId,"m7DeliveryReceiptEvidence",b.orderId),{status:"recorded"}),e=>e.code==="permission-denied");
  await assert.rejects(deleteDoc(doc(fs,"tenants",tenantId,"m7DeliveryReceiptEvidence",c.orderId)),e=>e.code==="permission-denied");

  await assert.rejects(deleteDoc(row),e=>e.code==="permission-denied");
  await tenant.collection("orders").doc("ordinary-"+id).set({tenantId,orderType:"takeaway",status:"pending",paymentStatus:"unpaid"});
  await updateDoc(doc(fs,"tenants",tenantId,"orders","ordinary-"+id),{status:"accepted"});
 }finally{await deleteClient(client);}
});
