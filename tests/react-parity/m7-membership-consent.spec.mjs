import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {offers,operate}=require("../../functions/m7-membership-acceptance.js")._privateForTests;
const raw={monthlyPrice:590,deliveryThreshold:10000,deliveryShareRate:5,monthlySlipQuota:100,annualMonths:12,discountType:"amount",discountValue:1180,vatMode:"inclusive",vatRate:7};
const now=new Date("2026-12-03T03:00:00+07:00");
const tid="fixture-tenant",owner="fixture-owner",admin="fixture-admin",superadmin="fixture-superadmin";
function setup(){
 const entries=new Map([
  ["users/"+owner,{role:"owner",active:true,tenantId:tid}],
  ["users/"+admin,{role:"admin",active:true,tenantId:tid}],
  ["users/"+superadmin,{role:"super_admin",active:true}],
  ["users/another-owner",{role:"owner",tenantId:"other-tenant"}],
  ["tenants/"+tid,{ownerUid:owner,active:true,planCode:"monthly",subscriptionExpiresAt:"2026-12-20",revenueShareSuspended:true}],
  ["platformSettings/subscriptionPricing",{...raw}],
 ]);
 const ref=path=>({path,collection:key=>({doc:id=>ref(path+"/"+key+"/"+id)})});
 const writes=[];
 const db={collection:key=>({doc:id=>ref(key+"/"+id)}),runTransaction:async fn=>{
  const queue=[];
  const tx={get:async r=>({exists:entries.has(r.path),data:()=>entries.get(r.path),ref:r}),
    create:(r,v)=>queue.push(["create",r.path,v]),set:(r,v)=>queue.push(["set",r.path,v]),
    update:(r,v)=>queue.push(["update",r.path,{...entries.get(r.path),...v}])};
  const result=await fn(tx);
  for(const [op,path,value] of queue){if(op==="create")assert.ok(!entries.has(path));entries.set(path,value);writes.push(path);}
  return result;
 }};
 const call=(uid,mode,data={})=>operate({db,auth:uid?{uid}:null,data,mode,now});
 return {entries,writes,call};
}
const rejected=(promise,code)=>assert.rejects(promise,e=>e.code===code);
test("canonical offer is tenant/plan/price bound, Thai date effective threshold, no defaults",()=>{
 const [m,y]=offers(tid,raw,"2026-12-03");
 assert.equal(m.price.monthlyPrice,590);assert.equal(y.price.annualPrice,5900);
 assert.notEqual(m.offerDigest,y.offerDigest);
 assert.notEqual(m.offerDigest,offers("other-tenant",raw,"2026-12-03")[0].offerDigest);
 assert.notEqual(m.offerDigest,offers(tid,{...raw,monthlyPrice:600},"2026-12-03")[0].offerDigest);
 assert.throws(()=>offers(tid,{},"2026-12-03"));
 const scheduled={...raw,deliveryThresholdVersions:[{effectiveOn:"2026-12-03",baselineThresholdCents:1000000,thresholdCents:2000000}]};
 assert.equal(offers(tid,scheduled,"2026-12-02")[0].price.deliveryThreshold,10000);
 assert.equal(offers(tid,scheduled,"2026-12-03")[0].price.deliveryThreshold,20000);
});
test("owner consent is auditable, retry idempotent, only new consent collection can change",async()=>{
 const {call,entries,writes}=setup();const before=structuredClone(entries.get("tenants/"+tid));
 const state=await call(owner,"own");assert.equal(state.writeEnabled,true);assert.equal(state.sourceCertified,false);
 const offer=state.offers[0],input={planCode:offer.planCode,offerDigest:offer.offerDigest,accepted:true};
 const sent=await call(owner,"submit",input);
 assert.equal(sent.latest.status,"pending");assert.equal(writes.length,2);assert.equal(sent.proposedSchedule.firstPaidDay,"2027-01-03");assert.equal(sent.proposedSchedule.issued,false);
 const again=await call(owner,"submit",input);assert.equal(again.latest.requestId,sent.latest.requestId);assert.equal(writes.length,2);
 await rejected(call(owner,"submit",{planCode:"yearly",offerDigest:state.offers[1].offerDigest,accepted:true}),"already-exists");
 assert.deepEqual(entries.get("tenants/"+tid),before);
 assert.ok(writes.every(p=>p.startsWith("m7MembershipConsent/")));
});
test("reject spoofed prices, stale offers, missing owner and cross-tenant read",async()=>{
 const {call,entries,writes}=setup(),o=(await call(owner,"own")).offers[0];
 const input={planCode:o.planCode,offerDigest:o.offerDigest,accepted:true};
 await rejected(call(null,"own"),"unauthenticated");
 await rejected(call(admin,"submit",input),"permission-denied");
 await rejected(call(owner,"platform",{tenantId:tid}),"permission-denied");
 await rejected(call("another-owner","own"),"permission-denied");
 await rejected(call(owner,"submit",{...input,tenantId:tid}),"invalid-argument");
 await rejected(call(owner,"submit",{...input,accepted:false}),"invalid-argument");
 entries.get("platformSettings/subscriptionPricing").monthlyPrice=600;
 await rejected(call(owner,"submit",input),"failed-precondition");
 entries.get("tenants/"+tid).ownerUid="different-owner";
 await rejected(call(owner,"submit",input),"permission-denied");assert.equal(writes.length,0);
});
test("review can reject but cannot activate, clear hold, create invoice or grant certification",async()=>{
 const {call,entries,writes}=setup(),before=structuredClone(entries.get("tenants/"+tid));
 const o=(await call(owner,"own")).offers[0];
 const sent=await call(owner,"submit",{planCode:o.planCode,offerDigest:o.offerDigest,accepted:true});
 const request={tenantId:tid,requestId:sent.latest.requestId,action:"approve",note:"ตรวจสอบเงื่อนไขสมาชิกและหลักฐานเรียบร้อยแล้ว"};
 assert.equal((await call(superadmin,"platform",{tenantId:tid})).latest.requestId,sent.latest.requestId);
 await rejected(call(superadmin,"review",request),"failed-precondition");
 await rejected(call(owner,"review",{...request,action:"reject"}),"permission-denied");
 await rejected(call(superadmin,"review",{...request,action:"reject",note:"short"}),"invalid-argument");
 assert.equal(writes.length,2);
 const result=await call(superadmin,"review",{...request,action:"reject"});
 assert.equal(result.latest.status,"rejected");assert.equal(result.proposedSchedule,null);assert.equal(result.sourceCertified,false);assert.equal(result.membershipTransitionApplied,false);
 assert.deepEqual(entries.get("tenants/"+tid),before);assert.equal(writes.length,3);
 await rejected(call(superadmin,"review",{...request,action:"reject"}),"failed-precondition");
});

test("historical master missing quota uses established 100, explicit malformed quota fails",async()=>{
 const old={...raw};delete old.monthlySlipQuota;
 assert.deepEqual(offers(tid,old,"2026-12-03"),offers(tid,raw,"2026-12-03"));
 for(const invalid of [null,"100",-1,1.5])assert.throws(()=>offers(tid,{...raw,monthlySlipQuota:invalid},"2026-12-03"));
 const {entries,call}=setup();entries.set("platformSettings/subscriptionPricing",old);
 const result=await call(owner,"own");assert.equal(result.writeEnabled,true);
 const o=result.offers[0];assert.equal(o.price.monthlySlipQuota,100);
 assert.equal((await call(owner,"submit",{planCode:o.planCode,offerDigest:o.offerDigest,accepted:true})).latest.status,"pending");
});
