import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {createRequire} from "node:module";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {operate,offers}=require("./m7-membership-acceptance")._privateForTests;
const adoption=require("./m7-native-adoption-emulator");
const journal=require("./m7-finance-emulator-journal");
const daily=require("./m7-native-daily-cycle-emulator");
const {receiver}=require("./platform-connect-receiver-policy");
const now=new Date("2026-12-03T00:00:00+07:00");
const pricing={monthlyPrice:590,deliveryThreshold:10000,deliveryShareRate:5,annualMonths:12,discountType:"amount",discountValue:1180,vatMode:"none",vatRate:0};
const receiverData={revision:1,receiver:{accountType:"01004",accountNumber:"1234567890",accountNameTH:"Fixture only",promptPayType:"phone",promptPayId:"0812345678"}};
test("clock is Bangkok 00:00 / 00:20 independent of server timezone",()=>{
 assert.deepEqual(daily.phase(new Date("2026-12-02T17:00:00Z")),{day:"2026-12-03",phase:"closed_before_hold"});
 assert.equal(daily.phase(new Date("2026-12-02T17:19:59Z")).phase,"closed_before_hold");
 assert.equal(daily.phase(new Date("2026-12-02T17:20:00Z")).phase,"closed_with_hold_window");
 assert.throws(()=>daily.phase(new Date(NaN)),/CLOCK/);
});
test("automatic invoice/hold rehearsal: frozen consent, explicit cutover, retries, corrections, no access write",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"daily-"+randomUUID()),db=getFirestore(app);
 try{
 const n=randomUUID(),tenantId="fixture-daily-"+n,actor="admin-"+n,owner="owner-"+n,key=randomBytes(32),root=db.collection("tenants").doc(tenantId);
 const priv=db.collection("platformPrivateSettings"),price=db.collection("platformSettings").doc("subscriptionPricing");
 await Promise.all([root.set({fixture:true,active:true,ownerUid:owner,subscriptionStatus:"active",activatedAt:new Date("2026-06-21T02:00:00Z")}),
 db.collection("users").doc(actor).set({active:true,role:"super_admin"}),db.collection("users").doc(owner).set({active:true,role:"owner",tenantId}),
 price.set(pricing),priv.doc("receiptReceiver").set(receiverData),priv.doc("paymentCollection").set({configured:true,selectedMethod:"bank_transfer"})]);
 const recv=await priv.doc("receiptReceiver").get();
 await priv.doc("connectPairingUatV1").set({receiverBinding:{revision:receiver(recv,"platform").revision,confirmed:true},devices:[{enabled:true,connectedMs:now.getTime()-1,expiresMs:now.getTime()+60000}]});
 const offer=offers(tenantId,pricing,"2026-12-03")[0];
 const submitted=await operate({db,auth:{uid:owner},data:{planCode:"monthly",offerDigest:offer.offerDigest,accepted:true},mode:"submit",now});
 const {record}=await adoption.approve({db,tenantId,auth:{uid:actor},requestId:submitted.latest.requestId,note:"Independent fixture review for daily cycle rehearsal",confirmed:true,now});
 const run=time=>daily.run({db,tenantId,actor,key,now:new Date(time)});
 const cutover=db.collection("m7EmulatorDailyRuns").doc(tenantId);
 await assert.rejects(run("2026-12-03T00:20:00+07:00"),/CUTOVER/);
 await cutover.set({synthetic:true,engine:"native_m7_fixture",legacySchedulerExcluded:false,adoptionId:record.adoptionId,contractDigest:record.contractDigest,effectiveOn:record.effectiveOn});
 await assert.rejects(run("2026-12-03T00:20:00+07:00"),/CUTOVER/);
 await cutover.update({legacySchedulerExcluded:true});
 const trial=await run("2026-12-03T00:20:00+07:00");
 assert.equal(trial.created,0);assert.equal(trial.matured,0);assert.deepEqual(trial.blockers,[]);
 const before=(await root.get()).updateTime;
 const at="2027-01-03T00:00:00+07:00";
 const results=await Promise.all([run(at),run(at)]);
 assert.equal(results.reduce((a,r)=>a+r.created,0),1);
 assert.equal(results.reduce((a,r)=>a+r.alreadyIssued,0),1);
 const early=await run("2027-01-03T00:19:59+07:00");assert.equal(early.holdsApproved,0);
 const late=await run("2027-01-03T00:20:00+07:00");assert.equal(late.holdsApproved,1);assert.equal(late.matured,1);
 assert.equal((await run("2027-01-03T00:21:00+07:00")).holdsApproved,0);
 const [month]= (await journal.inspect(db,tenantId,new Date(at))).invoices;
 await journal.settleFixture(db,tenantId,month.candidateKey,"fixture-receipt-"+n,59000);
 const settled=await run("2027-01-03T00:22:00+07:00");assert.equal(settled.matured,0);assert.equal(settled.wouldBlock,false);
 // Attributed closed Delivery: 10,500 goods -> 25 THB share.
 const id="fixture-closed",paidAt="2027-01-03T03:00:00.000Z";
 const order=root.collection("orders").doc(id),cash=root.collection("cashierActionAudit").doc(id);
 await Promise.all([order.set({tenantId,orderType:"delivery",paymentStatus:"paid",status:"paid",paidAt,totalAmount:10530,subtotalAmount:10500,deliveryFee:30,paymentMethod:"cod",deliveryProvider:"self",deliveryCodAuthorized:true,cashierCashReceipt:true,cashierCashReceivedBy:"cashier",cashierCashConfirmedBy:"cashier",cashierCashReceivedAt:paidAt,cashierCashConfirmedAt:paidAt}),
 cash.set({tenantId,uid:"cashier",kind:"order",orderIds:[id],amountSatang:1053000,action:"cashier_cash_physically_received",paymentEvidenceType:"cashier_manual_cash",createdAt:new Date(paidAt)})]);
 const closed=await run("2027-01-04T00:00:00+07:00");assert.equal(closed.created,1,JSON.stringify(closed));assert.equal(closed.convertedMonthly,1);
 const invoices=(await journal.inspect(db,tenantId,new Date("2027-01-04T00:00:00+07:00"))).invoices;
 assert.equal(invoices.find(i=>i.kind==="delivery_daily").grossCents,2500);
 assert.equal(invoices.find(i=>i.kind==="delivery_daily").status,"settled_credit");
 assert.equal(invoices.find(i=>i.kind==="monthly").status,"waived");
 assert.equal((await journal.inspect(db,tenantId,new Date("2027-01-04T00:00:00+07:00"))).balanceCents,56500);
 const replay=await run("2027-01-04T00:01:00+07:00");
 assert.equal(replay.created,0);assert.equal(replay.convertedMonthly,0);
 // Cancellation after issuance cannot delete or rewrite the original invoice.
 await order.update({status:"cancelled"});
 const correction=await run("2027-01-04T00:20:00+07:00");
 assert.deepEqual(correction.blockers,["ISSUED_CANDIDATE_CHANGED"]);assert.equal(correction.correctionRequired,1);assert.equal(correction.created,0);
 assert.equal((await journal.inspect(db,tenantId,new Date("2027-01-04T00:20:00+07:00"))).invoices.length,2);
 assert.equal((await root.get()).updateTime.isEqual(before),true);
 await cutover.update({legacySchedulerExcluded:false});
 await assert.rejects(run("2027-01-04T00:21:00+07:00"),/CUTOVER/);
 }finally{await deleteApp(app);}
});
