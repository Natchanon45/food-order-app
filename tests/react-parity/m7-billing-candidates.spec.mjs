import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {windowFor,schedule,calculate,holdWindow}=require("../../functions/m7-billing-candidates");
const base={tenantId:"fixture-shop",anchor:"2026-10-18",plan:"monthly",priceDigest:"a".repeat(64),monthlyCents:59000,annualCents:590000,thresholdCents:1000000,rateBasisPoints:500,asOf:"2026-11-20",dailyGoods:[]};
test("new policy trial and paid term use anniversary, not historical activation",()=>{
 const w=schedule({anchor:"2026-10-18",plan:"yearly"});
 assert.equal(w.trialEnd,"2026-11-17");assert.equal(w.firstPaidDay,"2026-11-18");assert.equal(w.firstPaidTermEnd,"2027-11-17");
 assert.equal(w.issued,false);
 assert.equal(windowFor("2027-01-31","2027-03-31","monthly").member.startDate,"2027-03-31");
 assert.equal(schedule({anchor:"2027-01-31",plan:"yearly"}).firstPaidTermEnd,"2028-02-27");
});
test("monthly prepayment at start of paid cycle, no old monthly catch-up",()=>{
 assert.equal(calculate({...base,asOf:"2026-11-17"}).candidates.length,0);
 const r=calculate({...base,asOf:"2026-12-19"});
 assert.equal(r.candidates.length,1);assert.equal(r.candidates[0].kind,"monthly");
 assert.equal(r.candidates[0].businessDate,"2026-12-18");assert.equal(r.candidates[0].grossCents,59000);
 assert.equal(r.candidates[0].policySuspendFrom,null);assert.equal(r.candidates[0].issued,false);
});
test("only above-cap closed-day merchandise is billed; prior test orders and future days excluded",()=>{
 const r=calculate({...base,dailyGoods:[
 {date:"2026-10-17",goodsCents:1500000},{date:"2026-11-18",goodsCents:1000000},
 {date:"2026-11-19",goodsCents:150000},{date:"2026-11-20",goodsCents:20000},{date:"2026-12-01",goodsCents:5000000}]});
 assert.equal(r.cycleGoodsCents,1170000);assert.equal(r.candidates.length,1);
 const [c]=r.candidates;assert.equal(c.grossCents,7500);assert.equal(c.eligibleCents,150000);
 assert.equal(c.policyDueDate,"2026-11-19");assert.equal(c.policySuspendFrom,"2026-11-20");assert.equal(c.financiallyCertified,false);
 const corrected=calculate({...base,dailyGoods:[{date:"2026-11-18",goodsCents:1000000},{date:"2026-11-19",goodsCents:160000}]});
 assert.equal(corrected.candidates[0].candidateKey,c.candidateKey);assert.notEqual(corrected.candidates[0].sourceDigest,c.sourceDigest);
});
test("exact cap unlocks slips but does not waive monthly fee; annual fee unaffected",()=>{
 const exact=calculate({...base,dailyGoods:[{date:"2026-11-18",goodsCents:1000000}]});
 assert.equal(exact.thresholdExceeded,false);assert.equal(exact.slipUnlimited,true);assert.equal(exact.candidates[0].kind,"monthly");
 const annual=calculate({...base,plan:"yearly",dailyGoods:[{date:"2026-11-18",goodsCents:1150000}]});
 assert.equal(annual.candidates[0].grossCents,590000);assert.equal(annual.candidates[1].grossCents,7500);
 const trial=calculate({...base,asOf:"2026-10-20",dailyGoods:[{date:"2026-10-19",goodsCents:1150000}]});
 assert.equal(trial.candidates.length,1);assert.equal(trial.candidates[0].kind,"delivery_daily");
});
test("invalid or duplicate source, unsafe money and pre-adoption dates fail closed",()=>{
 for(const patch of [{priceDigest:"bad"},{asOf:"2026-10-17"},{rateBasisPoints:10001},{monthlyCents:590.5},{dailyGoods:[{date:"2026-11-19",goodsCents:-1}]},{dailyGoods:[{date:"2026-11-19",goodsCents:1},{date:"2026-11-19",goodsCents:1}]}])assert.throws(()=>calculate({...base,...patch}));
});
test("Bangkok midnight cutoff 00:20 and next day",()=>{
 assert.equal(holdWindow("2026-12-03",new Date("2026-12-03T00:19:59+07:00")),false);
 assert.equal(holdWindow("2026-12-03",new Date("2026-12-03T00:20:00+07:00")),true);
 assert.equal(holdWindow("2026-12-04",new Date("2026-12-03T22:00:00+07:00")),false);
});
