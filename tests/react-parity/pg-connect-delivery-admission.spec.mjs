import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const a=require("../../functions/pg-connect-delivery-admission");
const receiver=require("../../functions/platform-connect-receiver-policy");
const qr=require("../../functions/payment-companion-qr-policy");
const tenantId="tenant-test-123",created=Date.parse("2026-12-01T02:44:19Z"),now=created+65000;
const storeData={bankName:"SCB",bankAccountNumber:"1234561677",bankAccountName:"Test",promptPayId:"0812345678",promptPayName:"Test"};
const store={data:()=>storeData,updateTime:{seconds:1,nanoseconds:2}};
const r=receiver.receiver(store,"tenant");
const link={confirmed:true,revision:r.revision,confirmedMs:created-1000};
const order={tenantId,orderType:"delivery",deliveryProvider:"lalamove",paymentMethod:"promptpay",paymentStatus:"pending_verification",status:"pending",totalAmount:614,createdAt:{toMillis:()=>created},paymentQrMode:"confirmed_order_5m",paymentQrStartedAtUTC:new Date(created).toISOString(),paymentQrExpiresAtUTC:new Date(created+300000).toISOString(),paymentQrReceiverRevision:qr.storeQrRevision(store),promptPayQRRecipientId:storeData.promptPayId,paymentQrSlipFallbackStatus:"not_required"};
const notice={id:"notice-1",eventId:"a".repeat(64),source:"line_scb_connect",amountSatang:61400,receiverSuffix:"X-1677",receiverRevision:r.revision,observedMs:created+60000,bankMs:created+60000,receivedMs:now,timeBasis:"device_observed_only"};
const pick=patch=>a.pick({orders:[{id:"order-1",order}],notices:[notice],notice,store,link,tenantId,now,...patch});
test("614 THB partial SCB LINE notice admits exactly one active, confirmed-receiver order",()=>{
 assert.equal(pick({}).candidate.id,"order-1");
 const full={...notice,timeBasis:"bank_display_time",bankMs:created+30000};
 assert.equal(pick({notice:full,notices:[full]}).candidate.id,"order-1");
});
test("stale receiver, account mismatch, bank mismatch, amount mismatch, old/late receipt and partial expiry fail closed",()=>{
 assert.equal(pick({link:{...link,revision:"stale"}}),null);
 for(const patch of [{receiverSuffix:"X-9999"},{source:"line_kbank_live"},{amountSatang:61300},{observedMs:created-1},{receivedMs:created+125000},{timeBasis:"device_observed_only",source:"bank_scb_easy"}]){
  const n={...notice,...patch};assert.equal(pick({notice:n,notices:[n]}),null);
 }
 assert.equal(pick({now:created+300000}),null);
 assert.equal(pick({link:{...link,confirmedMs:created+1}}),null);
});
test("duplicate amount windows, duplicate observations, previous admission and slip are never auto-admitted",()=>{
 for(const o of [{...order,paymentStatus:"paid"},{...order,status:"pending"}])
 assert.equal(pick({orders:[{id:"order-1",order},{id:"order-2",order:o}]}),null);
 assert.equal(pick({notices:[notice,{...notice,id:"notice-2"}]}),null);
 for(const patch of [{paymentSlipPath:"slip.png"},{companionKitchenRelease:{status:"admitted_unverified"}},{paymentQrReceiverRevision:"old"},{tenantId:"other-tenant"},{deliveryProvider:"unknown"}])
 assert.equal(pick({orders:[{id:"order-1",order:{...order,...patch}}]}),null);
});
test("test-only scope, no financial writes, ingest and claim are in same transaction",()=>{
 const env={GCLOUD_PROJECT:"test-project",PENGUIN_PG_CONNECT_TEST_PROJECT_ID:"test-project",PENGUIN_PG_CONNECT_TEST_TENANT_ID:tenantId};
 assert.equal(a.enabled(tenantId,env),true);
 assert.equal(a.enabled("other-tenant",env),false);
 assert.equal(a.enabled(tenantId,{...env,GCLOUD_PROJECT:"other"}),false);
 assert.equal(a.enabled(tenantId,{...env,FIRESTORE_EMULATOR_HOST:"localhost"}),false);
 const s=readFileSync("functions/pg-connect-delivery-admission.js","utf8"),ingest=readFileSync("functions/platform-connect-pairing.js","utf8");
 assert.match(s,/bankConfirmed:false,paymentVerified:false,canSettleInvoice:false,canDispatchRider:false/);
 assert.doesNotMatch(s,/paymentStatus\s*:\s*"paid"/);
 assert.match(s,/tx.create\(claim.ref/);
 assert.match(ingest,/scope==="tenant"\?await deliveryAdmission.prepare/);
 assert.match(ingest,/if\(admitted\)admitted.commit\(\)/);
});

test("customer progress is a read-only, scoped hint for plausible bank notices",()=>{
 const p=require("../../functions/pg-connect-customer-progress");
 const meta={receiverBinding:link,devices:[{id:"device-1",enabled:true,expiresMs:created+86400000}]};
 const ctx=p.eligible({order,store,meta,tenantId,now});
 assert.ok(ctx);
 const n={...notice,tenantId,scope:"tenant",deviceId:"device-1",verificationStatus:"unverified",paymentVerified:false};
 const matching=(notices)=>p.candidates({order,tenantId,now,context:ctx,notices});
 assert.equal(p.observed(matching([n])),true);
 assert.equal(p.observed(matching([{...n,timeBasis:"bank_display_time",bankMs:created+30000}])),true);
 assert.equal(p.observed(matching([n,{...n,id:"notice-2"}])),false);
 for(const patch of [{tenantId:"other-tenant"},{receiverSuffix:"X-9999"},{source:"line_kbank_live"},{amountSatang:61300},{deviceId:"unknown-device"},{observedMs:created-1},{receiverRevision:"stale"},{paymentVerified:true}]){
  assert.equal(p.observed(matching([{...n,...patch}])),false);
 }
 assert.equal(p.eligible({order,store,meta,tenantId,now:created+300000}),null);
 assert.equal(p.eligible({order:{...order,paymentStatus:"paid"},store,meta,tenantId,now}),null);
 const src=readFileSync("functions/pg-connect-customer-progress.js","utf8");
 assert.doesNotMatch(src,/\b(?:tx|db)\.(?:set|update|create|delete|runTransaction)\(/);
});

test("self delivery QR uses exactly the same matching and progress conditions",()=>{
 const self={...order,deliveryProvider:"self"};
 const full={...notice,timeBasis:"bank_display_time",bankMs:created+30000};
 for(const n of [notice,full]){
  assert.equal(pick({orders:[{id:"self-order",order:self}],notice:n,notices:[n]}).candidate.id,"self-order");
  assert.equal(pick({orders:[{id:"self-order",order:self},{id:"other",order}],notice:n,notices:[n]}),null);
  assert.equal(pick({orders:[{id:"self-order",order:{...self,totalAmount:615}}],notice:n,notices:[n]}),null);
 }
 const p=require("../../functions/pg-connect-customer-progress");
 const meta={receiverBinding:link,devices:[{id:"device-1",enabled:true,expiresMs:created+86400000}]};
 assert.ok(p.eligible({order:self,store,meta,tenantId,now}));
 assert.equal(p.eligible({order:{...self,deliveryProvider:"unknown"},store,meta,tenantId,now}),null);
 assert.equal(p.eligible({order:self,store,meta,tenantId,now:created+300000}),null);
});
