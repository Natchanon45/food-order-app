"use strict";
// Source: LUKKAJA 6d4ac1f merchant_immutable_invoice_proposal.go,
// merchant_delivery_daily_invoice_candidate.go and m7_operational_monthly_prepay.go.
// Pure candidate calculator; never an issued invoice, settlement or access decision.
const {createHash}=require("node:crypto");
const {validDateKey,cycleForDate,anniversaryDate,bangkokDateKey}=require("./billing-anniversary");
const HASH=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const hash=(...parts)=>createHash("sha256").update(parts.join("\n")).digest("hex");
const requireThat=(ok,code)=>{if(!ok)throw Error("M7_CANDIDATE_"+code);};
const cents=(v)=>Number.isSafeInteger(v)&&v>=0;
const add=(a,b)=>{requireThat(cents(a)&&cents(b)&&cents(a+b),"OVERFLOW");return a+b;};
const previous=day=>new Date(Date.parse(validDateKey(day)+"T00:00:00Z")-86400000).toISOString().slice(0,10);
const next=day=>new Date(Date.parse(validDateKey(day)+"T00:00:00Z")+86400000).toISOString().slice(0,10);
function windowFor(anchor,asOf,plan){
 validDateKey(anchor);validDateKey(asOf);
 requireThat(["monthly","yearly"].includes(plan)&&asOf>=anchor,"WINDOW");
 const trial=cycleForDate(anchor,anchor),delivery=cycleForDate(anchor,asOf);
 const firstPaidDay=trial.endExclusiveDate;
 if(asOf<firstPaidDay||plan==="monthly")return {trialStart:anchor,trialEnd:trial.endDate,firstPaidDay,inTrial:asOf<firstPaidDay,delivery,member:delivery};
 const month=firstPaidDay.slice(5,7);
 let year=Number(asOf.slice(0,4));
 let start=anniversaryDate(firstPaidDay,year+"-"+month);
 if(start>asOf)start=anniversaryDate(firstPaidDay,--year+"-"+month);
 requireThat(start>=firstPaidDay,"ANNUAL_ANCHOR");
 const end=anniversaryDate(firstPaidDay,(year+1)+"-"+month);
 return {trialStart:anchor,trialEnd:trial.endDate,firstPaidDay,inTrial:false,delivery,member:{startDate:start,endDate:previous(end),endExclusiveDate:end}};
}
function schedule({anchor,plan}){
 const w=windowFor(anchor,anchor,plan),paid=windowFor(anchor,w.firstPaidDay,plan);
 return {proposedEffectiveOn:anchor,trialStart:w.trialStart,trialEnd:w.trialEnd,firstPaidDay:w.firstPaidDay,
  firstPaidTermEnd:paid.member.endDate,firstDeliveryCycleEnd:w.delivery.endDate,
  hypothetical:true,issued:false,canChangeAccess:false};
}
// Source uses exact integer satang, and closed days only for Delivery drafts.
// Current-day sales are included only when deciding whether to propose a
// monthly prepayment. No monthly catch-up for closed prior cycles.
function calculate({tenantId,anchor,plan,priceDigest,monthlyCents,annualCents,thresholdCents,rateBasisPoints,asOf,dailyGoods}){
 requireThat(ID.test(tenantId||"")&&HASH.test(priceDigest||""),"SCOPE");
 requireThat([monthlyCents,annualCents,thresholdCents,rateBasisPoints].every(cents)&&monthlyCents>0&&annualCents>0&&thresholdCents>0&&rateBasisPoints<=10000,"PRICING");
 requireThat(Array.isArray(dailyGoods)&&dailyGoods.length<=3700,"HISTORY_BOUNDS");
 const w=windowFor(anchor,asOf,plan),seen=new Set(),totals=new Map(),candidates=[];
 const safe={issued:false,financiallyCertified:false,paymentSubmissionReady:false,canChangeAccess:false};
 let fingerprint="",cycleMarker="",cycleTotal=0;
 for(const row of [...dailyGoods].sort((a,b)=>String(a?.date).localeCompare(String(b?.date)))){
  const day=validDateKey(row?.date);
  requireThat(cents(row.goodsCents)&&!seen.has(day),"DAILY_SOURCE");seen.add(day);
  if(day<anchor||day>asOf)continue;
  const cycle=cycleForDate(anchor,day);
  if(cycle.startDate!==cycleMarker){cycleMarker=cycle.startDate;cycleTotal=0;fingerprint=hash("m7-firebase-closed-goods-v1",tenantId,priceDigest,cycleMarker);}
  const before=Math.max(0,cycleTotal-thresholdCents);
  cycleTotal=add(cycleTotal,row.goodsCents);
  totals.set(cycleMarker,cycleTotal);
  const eligible=Math.max(0,cycleTotal-thresholdCents)-before;
  fingerprint=hash(fingerprint,day,row.goodsCents);
  if(day>=asOf||!eligible)continue;
  const gross=Math.floor(eligible/10000)*rateBasisPoints+Math.floor(((eligible%10000)*rateBasisPoints+5000)/10000);
  if(!gross)continue;
  candidates.push({kind:"delivery_daily",candidateKey:hash("delivery-anniversary-excess-v1",tenantId,day),sourceDigest:fingerprint,priceDigest,
   businessDate:day,cycleStartDate:cycle.startDate,cycleEndDate:cycle.endDate,goodsCents:row.goodsCents,eligibleCents:eligible,grossCents:gross,
   policyDueDate:day,policySuspendFrom:next(day),...safe});
 }
 const currentGoods=totals.get(w.delivery.startDate)||0;
 if(!w.inTrial&&(plan==="yearly"||currentGoods<=thresholdCents)){
  const grossCents=plan==="monthly"?monthlyCents:annualCents;
  const start=w.member.startDate,end=w.member.endDate;
  candidates.unshift({kind:plan,candidateKey:hash("m7-firebase-membership-v1",tenantId,plan,start),
   sourceDigest:hash("m7-firebase-membership-v1",tenantId,plan,start,end,grossCents,priceDigest),priceDigest,
   businessDate:start,cycleStartDate:start,cycleEndDate:end,grossCents,policyDueDate:start,policySuspendFrom:null,...safe});
 }
 return {tenantId,asOf,trial:w.inTrial,firstPaidDay:w.firstPaidDay,deliveryCycleStart:w.delivery.startDate,deliveryCycleEnd:w.delivery.endDate,
  cycleGoodsCents:currentGoods,thresholdExceeded:currentGoods>thresholdCents,slipUnlimited:currentGoods>=thresholdCents,
  candidates,readOnly:true,writesPerformed:false,sourceCertified:false,canIssueRealInvoice:false,canChangeAccess:false};
}
function holdWindow(cutoff,now){
 validDateKey(cutoff);
 const day=bangkokDateKey(now);
 if(cutoff!==day)return cutoff<day;
 const part=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Bangkok",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
 const fields=Object.fromEntries(part.map(p=>[p.type,p.value]));
 return Number(fields.hour)*60+Number(fields.minute)>=20;
}
module.exports={windowFor,schedule,calculate,holdWindow};
