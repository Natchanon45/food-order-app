import test from "node:test";
import assert from "node:assert/strict";
import policy from "../../functions/platform-promptpay-wallet-request-policy.js";
import {generatePromptPayPayload} from "../../react-app/src/utils/promptPay.js";
const now=Date.parse("2026-11-26T03:00:00Z");
const context={method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:true,
 tenantActive:true,centralApproved:true,tenantId:"demo-tenant",
 receiverConfig:{revision:2,receiver:{accountType:"01014",accountNumber:"0000000000",
 accountNameTH:"ข้อมูลจำลอง",promptPayType:"phone",promptPayId:"0000000000"}}};
const input={amount:"300.25",referenceId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};
const plan=(patch={})=>policy.planRequest({context,input,now,...patch});
test("source request-first amount and receiver snapshot, 20-minute expiry, no credit",()=>{
 const {created,item}=plan();
 assert.equal(created,true);
 assert.equal(item.amountSatang,30025);
 assert.equal(item.expiresAtMs-now,20*60000);
 assert.equal(item.postedToRealWallet,false);
 assert.equal(policy.stateAt(item,item.expiresAtMs),"expired");
 // Synthetic payload only; never display or scan this fixture.
 const payload=generatePromptPayPayload(item.receiver.promptPayId,item.amountSatang/100);
 assert.match(payload,/5406300\.255802TH6304[0-9A-F]{4}$/);
});
test("requires real readiness from trusted service; no QR request from UI flag",()=>{
 for(const override of [{method:"stripe"},{collectionEnabled:false},
  {authorizedReceiptChannelReady:false},{centralApproved:false},{tenantActive:false}])
  assert.throws(()=>plan({context:{...context,...override}}),/TOPUP_NOT_READY/);
 assert.throws(()=>plan({context:{...context,receiverConfig:{revision:1,receiver:{...context.receiverConfig.receiver,promptPayId:""}}}}),/RECEIVER_NOT_READY/);
});
test("validates precise integer satang and exact request input",()=>{
 for(const amount of ["9.99","0","300.001","3e2","-10","1000000"])
  assert.throws(()=>plan({input:{...input,amount}}),/AMOUNT_INVALID/);
 assert.throws(()=>plan({input:{...input,tenantId:"other"}}),/REQUEST_INVALID/);
});
test("idempotency, immutable receiver, single pending and tenant separation",()=>{
 const item=plan().item;
 assert.deepEqual(plan({existing:item}),{created:false,item});
 assert.throws(()=>plan({existing:item,input:{...input,amount:"301"}}),/IDEMPOTENCY_CONFLICT/);
 assert.throws(()=>plan({existing:item,context:{...context,receiverConfig:{...context.receiverConfig,revision:3}}}),/IDEMPOTENCY_CONFLICT/);
 assert.throws(()=>plan({current:item}),/ALREADY_PENDING/);
 assert.throws(()=>plan({current:{...item,tenantId:"other"}}),/SCOPE_CONFLICT/);
 assert.throws(()=>plan({current:{...item,status:"canceled"}}),/RETRY_COOLDOWN/);
});
test("cancel only own still-pending unobserved request; never creates credit",()=>{
 const item=plan().item;
 assert.equal(policy.planCancel(item,context.tenantId,now+1000).status,"canceled");
 for(const args of [[item,"other",now],[item,context.tenantId,item.expiresAtMs],
  [{...item,paymentObserved:true},context.tenantId,now]])
  assert.throws(()=>policy.planCancel(...args),/CANCEL_NOT_ALLOWED/);
});
