import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {bankReferenceClaimIds}=require("./finance-slip-claims");
const {inspect,analyze}=require("./m7-payment-history-audit")._privateForTests;
test("counts are diagnostics, not payment or activation authority",()=>{
 const tenantId="fixture-shop",data={status:"approved",slip2GoReferenceId:"hidden-bank-ref",slipSha256:"a".repeat(64)};
 const id=bankReferenceClaimIds({referenceId:data.slip2GoReferenceId})[0];
 const report=analyze({tenantId,rows:[{channel:"revenue_share",id:"r",data},{channel:"hybrid",id:"h",data:{status:"paid",verification:{transRef:data.slip2GoReferenceId}}}],
 ownedClaims:[{id:"file_"+data.slipSha256,data:{tenantId,channel:"revenue_share",recordId:"r"}}],
 globalClaims:new Map([[id,{tenantId:"other",channel:"wallet_topup",recordId:"other-payment"}]]),pg:1,notices:2,stripeTest:1,truncated:false});
 assert.equal(report.channels.revenue_share.conflictingClaim,1);
 assert.equal(report.channels.hybrid.conflictingClaim,1);
 assert.equal(report.channels.hybrid.missingFileClaim,1);
 assert.equal(report.duplicateAliasRows,1);
 assert.equal(report.bankSettlementVerified,false);assert.equal(report.canApplyServiceCredit,false);assert.equal(report.sourceCertified,false);
 assert.ok(!JSON.stringify(report).includes("hidden-bank-ref"));assert.ok(!JSON.stringify(report).includes("other-payment"));
});
test("Firestore read-only: selected tenant, role guard, cross-tenant claim conflict, Stripe and PG separation",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"audit-"+randomUUID());
 const db=getFirestore(app),n=randomUUID(),tenantId="fixture-"+n,admin="admin-"+n,owner="owner-"+n;
 try{
  const root=db.collection("tenants").doc(tenantId),registry=db.collection("financeSlipClaims");
  const alias="hidden-ref-"+n,bank=bankReferenceClaimIds({referenceId:alias})[0],file="a".repeat(64);
  await Promise.all([
   root.set({active:true}),db.collection("users").doc(admin).set({active:true,role:"super_admin"}),
   db.collection("users").doc(owner).set({active:true,role:"owner",tenantId}),
   root.collection("revenueSharePayments").doc("share").set({tenantId,status:"approved",slip2GoReferenceId:alias,slipSha256:file}),
   registry.doc("file_"+file).set({tenantId,channel:"revenue_share",recordId:"share"}),
   registry.doc(bank).set({tenantId:"foreign-shop",channel:"wallet_topup",recordId:"secret-other"}),
   root.collection("lalamoveWalletTopups").doc("stripe").set({status:"approved",verificationProvider:"stripe"}),
   root.collection("cashierPgConnectReconciliations").doc("cashier").set({bankReceiptConfirmed:true}),
   root.collection("m7StripeTestReservations").doc("test").set({status:"verified_test"}),
   db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(tenantId).collection("notices").doc("notice").set({paymentVerified:false})
  ]);
  const input={db,auth:{uid:admin},data:{tenantId}};
  await assert.rejects(inspect({...input,auth:{uid:owner}}),e=>e.code==="permission-denied");
  await assert.rejects(inspect({...input,auth:null}),e=>e.code==="unauthenticated");
  await assert.rejects(inspect({...input,data:{tenantId,extra:true}}),e=>e.code==="invalid-argument");
  const before=(await root.get()).updateTime;
  const r=await inspect(input);
  assert.equal(r.channels.revenue_share.records,1);assert.equal(r.channels.revenue_share.withFileClaim,1);
  assert.equal(r.channels.revenue_share.conflictingClaim,1);assert.equal(r.channels.wallet_topup.stripeWallet,1);
  assert.equal(r.channels.wallet_topup.missingFileClaim,0);assert.equal(r.pgConnect.merchantNotices,1);
  assert.equal(r.pgConnect.merchantCashierReconciliations,1);assert.equal(r.pgConnect.platformBankEvidenceAvailable,false);
  assert.equal(r.stripeTestReservations,1);assert.equal(r.historyTruncated,false);assert.equal(r.writesPerformed,false);
  assert.equal((await root.get()).updateTime.isEqual(before),true);
  assert.ok(!JSON.stringify(r).includes(alias));assert.ok(!JSON.stringify(r).includes("secret-other"));
  const batch=db.batch();
  for(let i=0;i<101;i++)batch.set(root.collection("deliverySlipChecks").doc("fixture-"+i),{status:"matched"});
  await batch.commit();
  const limited=await inspect(input);assert.equal(limited.historyTruncated,true);assert.equal(limited.channels.merchant_delivery.records,100);
 }finally{await deleteApp(app);}
});
