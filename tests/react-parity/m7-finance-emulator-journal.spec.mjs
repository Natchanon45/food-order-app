import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const adminRequire=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=adminRequire("firebase-admin/app");
const {getFirestore}=adminRequire("firebase-admin/firestore");
const journal=require("../../functions/m7-finance-emulator-journal");
const {calculate}=require("../../functions/m7-billing-candidates");
const base={tenantId:"fixture-m7-"+Date.now(),anchor:"2026-10-18",plan:"monthly",priceDigest:"a".repeat(64),monthlyCents:59000,annualCents:590000,thresholdCents:1000000,rateBasisPoints:500,asOf:"2026-11-18",dailyGoods:[]};
test("production guard refuses any non-emulator project",async()=>{
 const app=initializeApp({projectId:"demo-wrong-project"},"wrong");
 try{await assert.rejects(journal.issue(getFirestore(app),base,calculate(base).candidates[0].candidateKey),/ISOLATION_REQUIRED/);}
 finally{await deleteApp(app);}
});
test("Firestore transaction: paid monthly -> credit -> daily offset -> renewal, idempotency and hold boundary",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"journal");
 const db=getFirestore(app);
 try{
  const month=calculate(base).candidates[0];
  const results=await Promise.all([journal.issue(db,base,month.candidateKey),journal.issue(db,base,month.candidateKey)]);
  assert.equal(results.filter(x=>x.created).length,1);
  await assert.rejects(journal.settleFixture(db,base.tenantId,month.candidateKey,"fixture-receipt-wrong",58999),/WRONG_RESIDUAL/);
  const receipt="fixture-receipt-"+base.tenantId;
  await journal.settleFixture(db,base.tenantId,month.candidateKey,receipt,59000);
  assert.equal((await journal.settleFixture(db,base.tenantId,month.candidateKey,receipt,59000)).created,false);
  const crossed={...base,asOf:"2026-11-20",dailyGoods:[{date:"2026-11-18",goodsCents:1000000},{date:"2026-11-19",goodsCents:150000}]};
  assert.equal((await journal.reclassify(db,crossed,month.candidateKey)).balanceCents,59000);
  assert.equal((await journal.reclassify(db,crossed,month.candidateKey)).created,false);
  const daily=calculate(crossed).candidates[0];
  const d=await journal.issue(db,crossed,daily.candidateKey);
  assert.equal(d.invoice.status,"settled_credit");assert.equal(d.balanceCents,51500);
  assert.equal((await journal.issue(db,crossed,daily.candidateKey)).created,false);
  await assert.rejects(journal.issue(db,{...crossed,dailyGoods:[...crossed.dailyGoods.slice(0,1),{date:"2026-11-19",goodsCents:160000}]},daily.candidateKey),/CORRECTION_REQUIRED/);
  const next={...base,asOf:"2026-12-18"},renew=calculate(next).candidates[0];
  const n=await journal.issue(db,next,renew.candidateKey);assert.equal(n.invoice.appliedCreditCents,51500);assert.equal(n.balanceCents,0);
  await assert.rejects(journal.settleFixture(db,base.tenantId,renew.candidateKey,receipt,7500),/RECEIPT_REUSED/);
  const newCross={...next,asOf:"2026-12-20",dailyGoods:[{date:"2026-12-18",goodsCents:1000000},{date:"2026-12-19",goodsCents:150000}]};
  const second=calculate(newCross).candidates[0];await journal.issue(db,newCross,second.candidateKey);
  assert.equal((await journal.inspect(db,base.tenantId,new Date("2026-12-20T00:19:59+07:00"))).holds.length,0);
  const final=await journal.inspect(db,base.tenantId,new Date("2026-12-20T00:20:00+07:00"));
  assert.equal(final.holds.length,1);assert.equal(final.holds[0].residualCents,7500);assert.equal(final.canChangeAccess,false);
  assert.equal(final.invoices.length,4);assert.equal(final.sequence,3);
  assert.equal((await db.collection("tenants").doc(base.tenantId).get()).exists,false);
 }finally{await deleteApp(app);}
});

test("Firestore: cross-shop receipt reuse blocked, annual fee cannot consume credit, prior-credit reversal is atomic",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"journal-more");
 const db=getFirestore(app);
 try{
  const a={...base,tenantId:"fixture-extra-"+Date.now()};
  const month=calculate(a).candidates[0];
  await journal.issue(db,a,month.candidateKey);
  const receipt="fixture-receipt-"+a.tenantId;
  await journal.settleFixture(db,a.tenantId,month.candidateKey,receipt,59000);
  const b={...a,tenantId:a.tenantId+"-other"};
  const other=calculate(b).candidates[0];
  await journal.issue(db,b,other.candidateKey);
  await assert.rejects(journal.settleFixture(db,b.tenantId,other.candidateKey,receipt,59000),/RECEIPT_REUSED/);
  const crossed={...a,asOf:"2026-11-20",dailyGoods:[{date:"2026-11-19",goodsCents:1150000}]};
  await journal.reclassify(db,crossed,month.candidateKey);
  const annual={...a,plan:"yearly",asOf:"2026-12-18"};
  const annualDraft=calculate(annual).candidates[0];
  const y=await journal.issue(db,annual,annualDraft.candidateKey);
  assert.equal(y.invoice.kind,"yearly");assert.equal(y.invoice.appliedCreditCents,0);
  assert.equal(y.balanceCents,59000);
  const next={...a,asOf:"2026-12-18"};
  const renew=calculate(next).candidates[0];
  const n=await journal.issue(db,next,renew.candidateKey);
  assert.equal(n.invoice.status,"settled_credit");assert.equal(n.balanceCents,0);
  const secondCross={...next,asOf:"2026-12-20",dailyGoods:[{date:"2026-12-19",goodsCents:1150000}]};
  const results=await Promise.all([journal.reclassify(db,secondCross,renew.candidateKey),journal.reclassify(db,secondCross,renew.candidateKey)]);
  assert.equal(results.filter(r=>r.created).length,1);
  assert.equal(results[0].balanceCents,59000);assert.equal(results[1].balanceCents,59000);
  const final=await journal.inspect(db,a.tenantId,new Date("2026-12-20T00:20:00+07:00"));
  assert.equal(final.sequence,3);
  assert.equal(final.invoices.find(i=>i.candidateKey===renew.candidateKey).status,"waived");
  assert.equal(final.operationalPosting,false);
 }finally{await deleteApp(app);}
});

test("Firestore: bounded order scan detects missing paid timestamp, excludes POS, shipping, pre-adoption and future",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"audit");
 const db=getFirestore(app);
 const {readPaidDeliveryAudit}=require("../../functions/m7-paid-delivery-audit");
 try{
  const tenantId="fixture-audit-"+Date.now();
  const ref=db.collection("tenants").doc(tenantId);await ref.set({fixture:true});
  const order=(date,extra={})=>({tenantId,orderType:"delivery",paymentStatus:"paid",status:"completed",
   paidAt:new Date(date+"T12:00:00+07:00"),totalAmount:1200,deliveryFee:100,subtotalAmount:1100,...extra});
  await Promise.all([
   ref.collection("orders").doc("before").set(order("2026-10-17")),
   ref.collection("orders").doc("goods").set(order("2026-11-19",{refundTotal:100})),
   ref.collection("orders").doc("pos").set(order("2026-11-19",{orderType:"pos"})),
   ref.collection("orders").doc("canceled").set(order("2026-11-19",{status:"cancelled"})),
   ref.collection("orders").doc("unpaid").set(order("2026-11-19",{paymentStatus:"unpaid"})),
   ref.collection("orders").doc("future").set(order("2026-12-01")),
   ref.collection("orders").doc("missing").set(order("2026-11-19",{paidAt:null})),
  ]);
  const input={db,tenantId,anchor:"2026-10-18",asOf:"2026-11-20"};
  let r=await readPaidDeliveryAudit(input);
  assert.equal(r.blockers,1);assert.equal(r.dailyGoods,null);assert.equal(r.closedSourceDigest,null);
  await ref.collection("orders").doc("missing").delete();
  r=await readPaidDeliveryAudit(input);
  assert.deepEqual(r.dailyGoods,[{date:"2026-11-19",goodsCents:100000}]);
  assert.equal(r.excludedBefore,1);assert.equal(r.excludedFuture,1);assert.equal(r.sourceCertified,false);
  assert.match(r.closedSourceDigest,/^[a-f0-9]{64}$/);
  await ref.collection("orders").doc("goods").update({refundTotal:200});
  const changed=await readPaidDeliveryAudit(input);assert.notEqual(r.closedSourceDigest,changed.closedSourceDigest);
  assert.equal(changed.dailyGoods[0].goodsCents,90000);
 }finally{await deleteApp(app);}
});

test("M7 provider-first payment and three-way holds: pending does not release; independent review and shared bank claim are atomic",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"provider-hold");
 const db=getFirestore(app);
 const {createHash}=await import("node:crypto");
 const sha=v=>createHash("sha256").update(v).digest("hex");
 const {claimRefs}=require("../../functions/finance-slip-claims");
 try{
  const nonce=String(Date.now()),tenantId="fixture-provider-"+nonce;
  const source={...base,tenantId,fixtureBeneficiaryDigest:sha("beneficiary-"+nonce)};
  const month=calculate(source).candidates[0],issued=(await journal.issue(db,source,month.candidateKey)).invoice;
  const annualSource={...source,plan:"yearly"},annual=calculate(annualSource).candidates[0];
  const annualInvoice=(await journal.issue(db,annualSource,annual.candidateKey)).invoice;
  const crossed={...source,asOf:"2026-11-20",dailyGoods:[{date:"2026-11-19",goodsCents:1150000}]};
  const daily=calculate(crossed).candidates[0],dailyInvoice=(await journal.issue(db,crossed,daily.candidateKey)).invoice;
  const approvals=[issued,annualInvoice,dailyInvoice].map(i=>({key:i.candidateKey,invoiceDigest:i.immutableDigest,cutoff:i.draft.policySuspendFrom||"2026-11-20",synthetic:true}));
  const now=new Date("2026-11-20T00:20:00+07:00");
  const get=async()=> (await journal.inspect(db,tenantId,now)).invoices;
  const before=journal.projectFixtureHolds(await get(),approvals,[],now,false);
  assert.equal(before.holds.filter(h=>h.matured).length,3);
  assert.throws(()=>journal.projectFixtureHolds([issued],[],[],now,false),/HOLD_COVERAGE/);
  const ownerUid="fixture-owner-"+nonce,reviewerUid="fixture-superadmin-"+nonce;
  const note="Independent synthetic reviewer inspected the provider result";
  const quote=(i,suffix)=>({attemptId:"fixture-attempt-"+nonce+"-"+suffix,ownerUid,sha256:sha(nonce+suffix),beneficiaryDigest:i.beneficiaryDigest,invoiceDigest:i.immutableDigest,netCents:i.grossCents-i.appliedCreditCents});
  const q=quote(issued,"monthly");
  await assert.rejects(journal.prepareFixtureProof(db,tenantId,month.candidateKey,{...q,beneficiaryDigest:sha("wrong")}),/QUOTE_STALE/);
  await journal.prepareFixtureProof(db,tenantId,month.candidateKey,q);
  assert.equal((await journal.prepareFixtureProof(db,tenantId,month.candidateKey,q)).created,false);
  const pending=journal.projectFixtureHolds(await get(),approvals,before.holds,now,false);
  assert.equal(pending.holds.find(h=>h.key===month.candidateKey).status,"open");assert.equal(pending.wouldBlock,true);
  const fresh=journal.projectFixtureHolds(await get(),approvals,[],now,false);
  assert.equal(fresh.holds.find(h=>h.key===month.candidateKey).status,"disputed");
  await assert.rejects(journal.reviewFixtureProof(db,tenantId,month.candidateKey,q.attemptId,{reviewerUid,action:"approve",note}),/REVIEW_STALE/);
  const matched={provider:"slip2go",status:"matched",code:"200200",amountMatched:true,receiverValidated:true,detectedAmount:590,transRef:"fixture-bank-"+nonce};
  assert.equal((await journal.recordFixtureProvider(db,tenantId,month.candidateKey,q.attemptId,matched)).attemptStatus,"provider_matched");
  await journal.reviewFixtureProof(db,tenantId,month.candidateKey,q.attemptId,{reviewerUid,action:"approve",note});
  assert.equal((await journal.reviewFixtureProof(db,tenantId,month.candidateKey,q.attemptId,{reviewerUid,action:"approve",note})).created,false);
  const event=(await db.collection("m7EmulatorOnlyReviewEvents").doc(q.attemptId).get()).data();
  assert.equal(event.syntheticBankCents,59000);assert.equal(event.synthetic,true);
  const after=journal.projectFixtureHolds(await get(),approvals,pending.holds,now,false);
  assert.equal(after.holds.find(h=>h.key===month.candidateKey).status,"resolved");assert.equal(after.wouldBlock,true);
  const qd=quote(dailyInvoice,"daily");
  await journal.prepareFixtureProof(db,tenantId,daily.candidateKey,qd);
  await assert.rejects(journal.recordFixtureProvider(db,tenantId,daily.candidateKey,qd.attemptId,{...matched,detectedAmount:75}),/ALREADY_CLAIMED/);
  // OCR cannot approve, and the original claim remains reserved.
  assert.equal((await journal.recordFixtureProvider(db,tenantId,daily.candidateKey,qd.attemptId,{provider:"google_vision",status:"matched",detectedAmount:75,amountMatched:true})).attemptStatus,"rejected");
  const qd2=quote(dailyInvoice,"daily-new");
  await journal.prepareFixtureProof(db,tenantId,daily.candidateKey,qd2);
  await journal.recordFixtureProvider(db,tenantId,daily.candidateKey,qd2.attemptId,{provider:"slip2go",status:"manual_review",reason:"slip2go_unavailable",fallbackAllowed:true});
  await assert.rejects(journal.reviewFixtureProof(db,tenantId,daily.candidateKey,qd2.attemptId,{reviewerUid,action:"approve",note}),/BANK_REFERENCE_REQUIRED/);
  await journal.reviewFixtureProof(db,tenantId,daily.candidateKey,qd2.attemptId,{reviewerUid,action:"approve",note,bankReference:"fixture-bank-daily-"+nonce});
  const qa=quote(annualInvoice,"yearly");
  await journal.prepareFixtureProof(db,tenantId,annual.candidateKey,qa);
  await journal.recordFixtureProvider(db,tenantId,annual.candidateKey,qa.attemptId,{...matched,transRef:"fixture-bank-yearly-"+nonce,detectedAmount:5900});
  await journal.reviewFixtureProof(db,tenantId,annual.candidateKey,qa.attemptId,{reviewerUid,action:"approve",note});
  const done=journal.projectFixtureHolds(await get(),approvals,before.holds,now,true);
  assert.equal(done.allFinancialHoldsResolved,true);assert.equal(done.wouldBlock,true);assert.equal(done.canChangeAccess,false);
  assert.equal(journal.projectFixtureHolds(await get(),approvals,before.holds,now,false).wouldBlock,false);
  assert.ok((await Promise.all(claimRefs(db,{sha256:q.sha256,transRef:matched.transRef}).map(r=>r.get()))).every(x=>x.exists));
  assert.equal((await db.collection("tenants").doc(tenantId).get()).exists,false);
 }finally{await deleteApp(app);}
});

test("normalized journal: immutable invoice, separate append-only credit events and revision consistency",{skip:process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187"},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"normalized-integrity");
 const db=getFirestore(app);
 const store=require("../../functions/m7-normalized-journal-store");
 try{
  const source={...base,tenantId:"fixture-normalized-"+Date.now()};
  const key=calculate(source).candidates[0].candidateKey;
  await journal.issue(db,source,key);
  const root=db.collection("m7EmulatorNormalizedJournals").doc(source.tenantId);
  const h1=(await root.get()).data();
  assert.equal(h1.version,store.VERSION);assert.equal(h1.invoiceCount,1);assert.equal(h1.revision,1);
  assert.equal(Object.hasOwn(h1,"invoices"),false);assert.equal(Object.hasOwn(h1,"events"),false);
  await journal.issue(db,source,key);assert.equal((await root.get()).data().revision,1);
  await journal.settleFixture(db,source.tenantId,key,"fixture-receipt-"+source.tenantId,59000);
  const crossed={...source,asOf:"2026-11-20",dailyGoods:[{date:"2026-11-19",goodsCents:1150000}]};
  await journal.reclassify(db,crossed,key);
  const head=(await root.get()).data();
  assert.equal(head.revision,3);assert.equal(head.eventCount,1);assert.equal(head.balanceCents,59000);
  const eventRef=root.collection("creditEvents").doc("000000000001");
  const original=(await eventRef.get()).data();
  assert.equal(original.event.amountCents,59000);
  const revs=(await root.collection("revisions").get()).docs.map(d=>d.data());
  assert.equal(revs.length,3);assert.equal(revs[2].previousAuditDigest,revs[1].auditDigest);
  assert.equal(revs[2].auditDigest,head.auditDigest);
  const now=new Date("2026-11-20T00:20:00+07:00");
  await eventRef.update({"event.amountCents":59001});
  await assert.rejects(journal.inspect(db,source.tenantId,now),/EVENT_INTEGRITY/);
  await eventRef.set(original);
  const invoiceRef=root.collection("invoices").doc(key),invoice=(await invoiceRef.get()).data();
  await invoiceRef.update({grossCents:1});
  await assert.rejects(journal.issue(db,crossed,calculate(crossed).candidates[0].candidateKey),/STATE_DIGEST_MISMATCH/);
  assert.equal((await root.get()).data().revision,3);
  await invoiceRef.set(invoice);
  const revRef=root.collection("revisions").doc("000000000003"),rev=(await revRef.get()).data();
  await revRef.update({balanceCents:0});
  await assert.rejects(journal.inspect(db,source.tenantId,now),/REVISION_DIGEST_MISMATCH/);
  await revRef.set(rev);
  assert.equal((await journal.inspect(db,source.tenantId,now)).balanceCents,59000);
  assert.equal(store.digest({b:2,a:1}),store.digest({a:1,b:2}));
 }finally{await deleteApp(app);}
});
