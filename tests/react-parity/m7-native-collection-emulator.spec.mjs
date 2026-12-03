import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const journal=require("./m7-finance-emulator-journal");
const p=require("./m7-native-collection-policy");
const {calculate}=require("./m7-billing-candidates");
const {walletCandidate}=require("./platform-line-match-policy");
const receiver={revision:1,accountType:"01014",bankCode:"scb",accountNumber:"0000000123",accountName:"Fixture",promptPayType:"phone",promptPayId:"0000000000",promptPayReady:true};
const current={ready:true,revision:"a".repeat(64),bankCode:"scb",accountLast4:"0123"};
const now=Date.parse("2026-11-18T03:00:45Z");
const base={tenantId:"fixture-native-"+randomUUID(),anchor:"2026-10-18",plan:"monthly",priceDigest:"a".repeat(64),monthlyCents:59000,annualCents:590000,thresholdCents:1000000,rateBasisPoints:500,asOf:"2026-11-18",dailyGoods:[],fixtureBeneficiaryDigest:p.receiverDigest(receiver)};
const notice={source:"line_scb_connect",appPackage:"jp.naver.line.android",receiverSuffix:"X-0123",amountSatang:59000,timeBasis:"bank_display_time",bankMs:now-45000,observedMs:now-1000};
const enabled=process.env.FIRESTORE_EMULATOR_HOST==="127.0.0.1:8187";
test("unknown amount locks fail closed; invoice purpose never goes into wallet matching",()=>{
 assert.equal(p.holdOccupied({status:"observed",expiresAtMs:now-1,blockedUntilMs:now+1},now),true);
 assert.equal(p.holdOccupied({status:"unexpected",expiresAtMs:0,blockedUntilMs:0},now),true);
 assert.equal(p.walletHold({purpose:"m7_invoice"}),false);
 assert.equal(walletCandidate({witness:{paymentVerified:false},collection:{configured:true,selectedMethod:"bank_transfer"},tenant:{active:true},settings:{accountMode:"fod_central",fodCentralApproved:true},request:{},hold:{purpose:"m7_invoice"},now}),null);
});
test("QR reserves exact invoice residual in shared wallet amount namespace; notice does not settle",{skip:!enabled},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"native-qr"),db=getFirestore(app);
 try{
 const k=calculate(base).candidates[0].candidateKey,referenceId=randomUUID();
 await journal.issue(db,base,k);
 const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-59000");
 await holdRef.set({purpose:"wallet_topup",status:"reserved",expiresAtMs:now+1000,blockedUntilMs:now+2000});
 await assert.rejects(journal.reserveFixtureQr(db,base.tenantId,k,{referenceId,receiver,now:now-20000}),/QR_AMOUNT_RESERVED/);
 await holdRef.delete(); // isolated fixture only
 const r=await journal.reserveFixtureQr(db,base.tenantId,k,{referenceId,receiver,now:now-20000});
 assert.equal(r.request.amountSatang,59000);
 assert.equal((await holdRef.get()).data().purpose,"m7_invoice");
 const other={...base,tenantId:base.tenantId+"-other"},k2=calculate(other).candidates[0].candidateKey;
 await journal.issue(db,other,k2);
 await assert.rejects(journal.reserveFixtureQr(db,other.tenantId,k2,{referenceId:randomUUID(),receiver,now}),/QR_AMOUNT_RESERVED/);
 const arg={referenceId,receiver,current,confirmed:true,notice,now};
 await assert.rejects(journal.observeFixtureQr(db,base.tenantId,k,{...arg,notice:{...notice,amountSatang:58999}}),/QR_MATCH_REJECTED/);
 await assert.rejects(journal.observeFixtureQr(db,base.tenantId,k,{...arg,receiver:{...receiver,revision:2}}),/QR_MATCH_REJECTED/);
 assert.equal((await journal.observeFixtureQr(db,base.tenantId,k,arg)).created,true);
 assert.equal((await journal.observeFixtureQr(db,base.tenantId,k,arg)).created,false);
 const s=await journal.inspect(db,base.tenantId,new Date(now));
 assert.equal(s.invoices[0].status,"pending_review");assert.equal(s.invoices[0].syntheticBankCents,0);
 assert.equal(s.balanceCents,0);assert.equal(s.canChangeAccess,false);
 assert.equal((await holdRef.get()).data().status,"observed");
 await assert.rejects(journal.closeFixtureQr(db,base.tenantId,k,{referenceId,now,action:"cancel"}),/QR_CLOSE_NOT_ALLOWED/);
 const review={referenceId,reviewerUid:"fixture-superadmin-native",bankReference:"fixture-bank-"+randomUUID(),amountSatang:59000,beneficiaryDigest:base.fixtureBeneficiaryDigest,note:"Synthetic independent statement confirmation"};
 await assert.rejects(journal.reviewFixtureQr(db,base.tenantId,k,{...review,amountSatang:58999}),/QR_REVIEW_SCOPE/);
 const refs=require("./finance-slip-claims").bankReferenceClaimIds({transRef:review.bankReference});
 const claim=db.collection("financeSlipClaims").doc(refs[0]);
 await claim.create({channel:"wallet_topup",synthetic:true});
 await assert.rejects(journal.reviewFixtureQr(db,base.tenantId,k,review),/ALREADY_CLAIMED/);
 await claim.delete();
 const decisions=await Promise.all([journal.reviewFixtureQr(db,base.tenantId,k,review),journal.reviewFixtureQr(db,base.tenantId,k,review)]);
 assert.equal(decisions.filter(d=>d.created).length,1);
 assert.equal(decisions[0].invoice.syntheticBankCents,59000);
 assert.equal(decisions[0].invoice.status,"paid");
 const crossed={...base,asOf:"2026-11-20",dailyGoods:[{date:"2026-11-19",goodsCents:1150000}]};
 assert.equal((await journal.reclassify(db,crossed,k)).balanceCents,59000);
 const daily=calculate(crossed).candidates[0];
 assert.equal((await journal.issue(db,crossed,daily.candidateKey)).balanceCents,51500);
 }finally{await deleteApp(app);}
});
test("Stripe exact invoice residual, live purpose/account, test rejection and atomic global intent claim",{skip:!enabled},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"native-stripe"),db=getFirestore(app);
 try{
 const source={...base,tenantId:base.tenantId+"-stripe",plan:"yearly"};
 const k=calculate(source).candidates[0].candidateKey;
 await journal.issue(db,source,k);
 const attemptId=randomUUID(),accountId="acct_Fixture123456789",sessionId="cs_live_Fixture"+randomUUID().replaceAll("-","");
 const {attempt:a}=await journal.reserveFixtureStripe(db,source.tenantId,k,{attemptId,accountId,sessionId});
 assert.equal(a.amountSatang,590000);
 const metadata={purpose:p.PURPOSE,tenantId:source.tenantId,invoiceKey:k,invoiceDigest:a.invoiceDigest,attemptId,kind:"yearly"};
 const intent={id:"pi_Fixture"+randomUUID().replaceAll("-",""),livemode:true,status:"succeeded",currency:"thb",amount:a.amountSatang,amount_received:a.amountSatang,metadata,payment_method_types:["promptpay"]};
 const session={id:sessionId,livemode:true,mode:"payment",status:"complete",payment_status:"paid",currency:"thb",amount_total:a.amountSatang,client_reference_id:attemptId,metadata,payment_intent:intent.id,payment_method_types:["promptpay"]};
 const input={attemptId,account:accountId,session,intent};
 for(const patch of [{account:"acct_Wrong123456789"},{session:{...session,livemode:false}},{session:{...session,metadata:{...metadata,purpose:"penguin_lalamove_wallet_live"}}},{intent:{...intent,amount_received:a.amountSatang-1}},{intent:{...intent,transfer_data:{destination:"acct_fixture"}}}])
  await assert.rejects(journal.settleFixtureStripe(db,source.tenantId,k,{...input,...patch}),/STRIPE_PROOF_REJECTED/);
 const claimRef=db.collection("stripeWalletLiveIntentClaims").doc(intent.id);
 await claimRef.create({purpose:"wallet_topup",synthetic:true});
 await assert.rejects(journal.settleFixtureStripe(db,source.tenantId,k,input),/STRIPE_PROOF_REJECTED/);
 await claimRef.delete();
 const result=await Promise.all([journal.settleFixtureStripe(db,source.tenantId,k,input),journal.settleFixtureStripe(db,source.tenantId,k,input)]);
 assert.equal(result.filter(x=>x.created).length,1);
 assert.equal(result[0].invoice.syntheticBankCents,590000);assert.equal(result[0].invoice.status,"paid");
 assert.equal((await claimRef.get()).data().purpose,p.PURPOSE);
 assert.equal((await db.collection("tenants").doc(source.tenantId).get()).exists,false);
 }finally{await deleteApp(app);}
});

test("canceled/expired QR retains amount hold and late close cannot overwrite replacement",{skip:!enabled},async()=>{
 const app=initializeApp({projectId:"demo-penguin-m7-journal"},"native-cancel"),db=getFirestore(app);
 try{
 const source={...base,tenantId:base.tenantId+"-cancel",monthlyCents:59123};
 const k=calculate(source).candidates[0].candidateKey,referenceId=randomUUID();
 await journal.issue(db,source,k);
 await journal.reserveFixtureQr(db,source.tenantId,k,{referenceId,receiver,now});
 assert.equal((await journal.closeFixtureQr(db,source.tenantId,k,{referenceId,now:now+1,action:"cancel"})).created,true);
 await assert.rejects(journal.reserveFixtureQr(db,source.tenantId,k,{referenceId:randomUUID(),receiver,now:now+2}),/QR_AMOUNT_RESERVED/);
 const later=now+p.TTL+p.BUFFER+1,second=randomUUID();
 await journal.reserveFixtureQr(db,source.tenantId,k,{referenceId:second,receiver,now:later});
 await assert.rejects(journal.closeFixtureQr(db,source.tenantId,k,{referenceId:second,now:later+1,action:"expire"}),/QR_CLOSE_NOT_ALLOWED/);
 assert.equal((await journal.closeFixtureQr(db,source.tenantId,k,{referenceId,now:later+2,action:"cancel"})).created,false);
 assert.equal((await db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-59123").get()).data().referenceId,second);
 await journal.closeFixtureQr(db,source.tenantId,k,{referenceId:second,now:later+p.TTL,action:"expire"});
 const final=await journal.inspect(db,source.tenantId,new Date(later+p.TTL));
 assert.equal(final.invoices[0].status,"issued");assert.equal(final.invoices[0].syntheticBankCents,0);
 }finally{await deleteApp(app);}
});
