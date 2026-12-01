import test from "node:test";
import assert from "node:assert/strict";
import store from "../../functions/platform-promptpay-wallet-request-store.js";
const now=Date.parse("2026-11-26T03:00:00Z");
const input={referenceId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",amount:"100.00"};
const auth={uid:"qa-owner"};
const ready=async()=>({method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:true});
function fixture(){
 const docs=new Map([
  ["users/qa-owner",{active:true,role:"owner",tenantId:"qa-a"}],
  ["users/qa-other",{active:true,role:"owner",tenantId:"qa-b"}],
  ["tenants/qa-a",{active:true}],["tenants/qa-b",{active:true}],
  ["tenants/qa-a/settings/lalamove",{accountMode:"fod_central",fodCentralApproved:true}],
  ["tenants/qa-a/settings/lalamoveWallet",{balance:250,currency:"THB"}],
  ["tenants/qa-b/settings/lalamove",{accountMode:"fod_central",fodCentralApproved:true}],
  ["platformPrivateSettings/receiptReceiver",{revision:1,receiver:{accountType:"01014",accountNameTH:"fixture only",accountNumber:"0000000000",promptPayType:"phone",promptPayId:"0000000000"}}]
 ]);
 const ref=path=>({path,collection:n=>ref(path+"/"+n),doc:n=>ref(path+"/"+n)});
 const db={collection:ref,async runTransaction(fn){
  const writes=[];
  const result=await fn({get:async r=>({data:()=>structuredClone(docs.get(r.path))}),
   create(r,v){assert.ok(!docs.has(r.path));writes.push([r.path,v]);},
   set(r,v){writes.push([r.path,v]);}});
  for(const [path,v] of writes)docs.set(path,structuredClone(v));
  return result;
 }};
 return {docs,db};
}
test("request, read, idempotent retry and cancel persist under only authorized tenant, balance unchanged",async()=>{
 const {db,docs}=fixture();
 const a=await store.createWalletRequest(db,auth,input,ready,now);
 assert.equal(a.created,true);assert.equal(a.item.amountSatang,10000);assert.equal(a.item.postedToRealWallet,false);
 assert.equal(Object.hasOwn(a.item,"receiver"),false);
 assert.deepEqual(await store.readWalletRequest(db,auth,now),a.item);
 assert.equal((await store.createWalletRequest(db,auth,input,ready,now)).created,false);
 assert.equal(await store.readWalletRequest(db,{uid:"qa-other"},now),null);
 await assert.rejects(store.cancelWalletRequest(db,{uid:"qa-other"},{referenceId:input.referenceId},now),/CANCEL_NOT_ALLOWED/);
 const canceled=await store.cancelWalletRequest(db,auth,{referenceId:input.referenceId},now+1000);
 assert.equal(canceled.status,"canceled");
 assert.equal(docs.get("tenants/qa-a/settings/lalamoveWallet").balance,250);
 assert.equal([...docs.keys()].some(k=>k.includes("lalamoveWalletTransactions")),false);
});
test("no trusted readiness or inactive channel means no request and no writes",async()=>{
 const {db,docs}=fixture();const size=docs.size;
 await assert.rejects(store.createWalletRequest(db,auth,input,undefined,now),/AUTHORIZED_RECEIPT_CHANNEL_REQUIRED/);
 await assert.rejects(store.createWalletRequest(db,auth,input,async()=>({method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:false}),now),/TOPUP_NOT_READY/);
 await assert.rejects(store.createWalletRequest(db,{uid:"missing"},input,ready,now),/ACCESS_DENIED/);
 assert.equal(docs.size,size);
});

test("same amount held across shops, including after cancellation; exact distinct amounts remain independent",async()=>{
 const {db,docs}=fixture();
 const other={uid:"qa-other"}, second={...input,referenceId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"};
 const first=await store.createWalletRequest(db,auth,input,ready,now);
 await assert.rejects(store.createWalletRequest(db,other,second,ready,now),/TOPUP_AMOUNT_RESERVED/);
 assert.equal(await store.readWalletRequest(db,other,now),null);
 await store.cancelWalletRequest(db,auth,{referenceId:input.referenceId},now+1000);
 const hold=docs.get("platformPromptPayWalletAmountHoldsV1/THB-10000");
 assert.equal(hold.status,"canceled");
 assert.equal(hold.blockedUntilMs,first.item.expiresAtMs+20*60000);
 await assert.rejects(store.createWalletRequest(db,other,second,ready,hold.blockedUntilMs-1),/TOPUP_AMOUNT_RESERVED/);
 const reuse=await store.createWalletRequest(db,other,second,ready,hold.blockedUntilMs);
 assert.equal(reuse.created,true);
 assert.equal(docs.get("platformPromptPayWalletAmountHoldsV1/THB-10000").tenantId,"qa-b");
 const distinct=await store.createWalletRequest(db,auth,{referenceId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",amount:"100.01"},ready,hold.blockedUntilMs);
 assert.equal(distinct.item.amountSatang,10001);
});
test("malformed hold blocks request; missing hold prevents retry or cancellation",async()=>{
 const {db,docs}=fixture(),path="platformPromptPayWalletAmountHoldsV1/THB-10000";
 docs.set(path,{blockedUntilMs:0});
 await assert.rejects(store.createWalletRequest(db,auth,input,ready,now),/TOPUP_AMOUNT_HOLD_INVALID/);
 docs.delete(path);
 await store.createWalletRequest(db,auth,input,ready,now);
 docs.delete(path);
 await assert.rejects(store.createWalletRequest(db,auth,input,ready,now),/TOPUP_AMOUNT_HOLD_INVALID/);
 await assert.rejects(store.cancelWalletRequest(db,auth,{referenceId:input.referenceId},now+1000),/TOPUP_AMOUNT_HOLD_INVALID/);
});

test("single-tenant full-amount pilot is fail-closed and requires independent readiness",async()=>{
 const {db,docs}=fixture(),path="platformPrivateSettings/promptPayWalletPilot";
 const original=docs.size;
 await assert.rejects(store.createPilotWalletRequest(db,auth,input,ready,now),/PILOT_NOT_ALLOWED/);
 assert.equal(docs.size,original);
 docs.set(path,{enabled:true,tenantId:"qa-a",amountSatang:10000});
 const count=docs.size;
 let providerChecks=0;
 const unavailable=async()=>{providerChecks++;return {method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:false};};
 await assert.rejects(store.createPilotWalletRequest(db,{uid:"qa-other"},input,unavailable,now),/PILOT_NOT_ALLOWED/);
 await assert.rejects(store.createPilotWalletRequest(db,auth,{...input,amount:"99.50"},unavailable,now),/PILOT_AMOUNT_MISMATCH/);
 assert.equal(providerChecks,0);
 await assert.rejects(store.createPilotWalletRequest(db,auth,input,unavailable,now),/TOPUP_NOT_READY/);
 assert.equal(docs.size,count);
 const result=await store.createPilotWalletRequest(db,auth,input,ready,now);
 assert.equal(result.item.amountSatang,10000);
 assert.equal(result.item.expiresAtMs-now,15*60000);
 assert.equal(result.item.postedToRealWallet,false);
 assert.equal(docs.get("tenants/qa-a/settings/lalamoveWallet").balance,250);
 assert.equal((await store.createPilotWalletRequest(db,auth,input,ready,now)).created,false);
 assert.equal([...docs.keys()].some(k=>k.includes("lalamoveWalletTransactions")),false);
});
