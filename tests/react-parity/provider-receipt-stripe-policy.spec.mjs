import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import policy from "../../functions/provider-receipt-stripe-policy.js";
const now=Date.parse("2026-11-26T02:00:00.000Z");
const accountId="acct_fixtureaccount123";
const intent={id:"pi_fixtureintent123",object:"payment_intent",livemode:true,status:"succeeded",
 currency:"thb",amount:9900,amount_received:9900,payment_method_types:["promptpay"],
 metadata:{tenantId:"untrusted-metadata"},customer:"cus_fixture"};
const event={id:"evt_fixtureevent123",object:"event",type:"payment_intent.succeeded",livemode:true,
 created:now/1000-20,account:accountId,data:{object:intent}};
const secret="whsec_synthetic_fixture_only";
const binding={enabled:true,accountId,scope:"tenant",tenantId:"shop-a"};
function fixture(e=event,overrides={}){
 const raw=Buffer.from(JSON.stringify(e));const t=now/1000;
 const signature="t="+t+",v1="+createHmac("sha256",secret).update(t+".").update(raw).digest("hex");
 return {raw,signature,signingSecret:secret,binding,retrievedEvent:e,retrievedIntent:e.data.object,
  retrievedAccount:{object:"account",id:accountId},now,...overrides};
}
const prepare=policy.prepareStripeReceipt;
test("offline signed fixture projects only canonical non-settling receipt",()=>{
 const {id,record}=prepare(fixture());
 assert.match(id,/^[a-f0-9]{64}$/);
 assert.equal(record.tenantId,"shop-a");
 assert.equal(record.amountMinor,9900);
 assert.equal(record.paymentVerified,false);
 assert.equal(record.source,"provider");
 for(const value of [accountId,intent.id,event.id,"cus_fixture","untrusted-metadata"])
  assert.equal(JSON.stringify(record).includes(value),false);
});
test("missing, altered, stale or mismatched signature fails closed",()=>{
 for(const override of [{signature:""},{signature:"t=1,v1="+"a".repeat(64)},
  {raw:Buffer.from("{}")},{now:now+301000}])assert.throws(()=>prepare(fixture(event,override)),/REJECTED/);
});
test("test-mode, other event types, failed payment, non-THB and non-PromptPay rejected",()=>{
 for(const e of [{...event,livemode:false},{...event,type:"payment_intent.processing"},
  ...[{livemode:false},{status:"processing"},{currency:"usd"},{amount_received:0},
  {amount_received:9899},{payment_method_types:["card"]},{transfer_data:{destination:"other"}}]
   .map(p=>({...event,data:{object:{...intent,...p}}}))])
  assert.throws(()=>prepare(fixture(e)),/REJECTED/);
});
test("requires server-side enabled binding and independently matching account, event and intent",()=>{
 for(const override of [{binding:{...binding,enabled:false}},
  {retrievedAccount:{object:"account",id:"acct_anotheraccount123"}},
  {retrievedEvent:{...event,id:"evt_otherfixture123"}},
  {retrievedIntent:{...intent,amount:10000,amount_received:10000}},
  {retrievedIntent:{...intent,id:"pi_otherfixture123"}}])
  assert.throws(()=>prepare(fixture(event,override)),/REJECTED/);
 const other={...event,account:"acct_anotheraccount123"};
 assert.throws(()=>prepare(fixture(other)),/REJECTED/);
});
test("repeat delivery yields identical identity; changed scope changes fingerprint not ID",()=>{
 const first=prepare(fixture()),second=prepare(fixture());
 assert.deepEqual(first,second);
 const changed=prepare(fixture(event,{binding:{...binding,tenantId:"shop-b"}}));
 assert.equal(first.id,changed.id);
 assert.notEqual(first.record.fingerprint,changed.record.fingerprint);
});
