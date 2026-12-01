import test from "node:test";
import assert from "node:assert/strict";
import policy from "../../functions/platform-promptpay-wallet-reconciliation-policy.js";
import requestPolicy from "../../functions/platform-promptpay-wallet-request-policy.js";
import claims from "../../functions/finance-slip-claims.js";
const start=Date.parse("2026-11-26T03:00:00Z"),now=start+1000;
const request=requestPolicy.planRequest({now:start,input:{amount:"300.25",referenceId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},
 context:{tenantId:"demo-tenant",method:"bank_transfer",collectionEnabled:true,authorizedReceiptChannelReady:true,tenantActive:true,centralApproved:true,
 receiverConfig:{revision:1,receiver:{accountType:"01014",accountNumber:"0000000000",accountNameTH:"fixture only",promptPayType:"phone",promptPayId:"0000000000"}}}}).item;
const hold={status:"reserved",tenantId:request.tenantId,referenceId:request.id,currency:"THB",amountSatang:request.amountSatang,
 expiresAtMs:request.expiresAtMs,blockedUntilMs:request.expiresAtMs+20*60000};
// Deliberately synthetic input; not an actual bank adapter or a real receipt.
const evidence={source:"bank_authoritative",paymentVerified:true,scope:"platform",currency:"THB",receiverFingerprint:request.receiverFingerprint,
 requestReferenceId:request.id,occurredAtMs:now,amountSatang:30025,bankReferenceId:"fixture-bank-ref",bankTransactionId:"fixture-bank-trans"};
const base={request,hold,evidence,existingClaimIds:[],existingTopup:false,existingLedger:false,wallet:{balance:1000,currency:"THB"},now};
const run=patch=>policy.preflight({...base,...patch});
test("fixture computes exact satang preview only; shared slip bank claim namespace",()=>{
 const v=run({});
 assert.equal(v.eligible,true);assert.equal(v.balanceBeforeSatang,100000);assert.equal(v.balanceAfterSatang,130025);
 assert.equal(v.postedToRealWallet,false);
 const old=claims.claimIds({sha256:"a".repeat(64),referenceId:evidence.bankTransactionId,transRef:evidence.bankReferenceId});
 assert.deepEqual(v.claimIds,old.filter(x=>x.startsWith("bank_")));
 assert.ok(v.claimIds.every(x=>!x.includes("fixture")));
});
test("pairing tests, phone observations and unverified provider records cannot pass",()=>{
 for(const e of [null,{...evidence,source:"line_companion"},{...evidence,source:"provider",paymentVerified:false},
 {...evidence,paymentVerified:false},{...evidence,scope:"tenant"},{...evidence,requestReferenceId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"},
 {...evidence,receiverFingerprint:"f".repeat(64)}]){
  const v=run({evidence:e});assert.equal(v.eligible,false);assert.equal(v.postedToRealWallet,false);
 }
});
test("mismatched amount, late or early evidence, expired and canceled requests denied",()=>{
 assert.equal(run({evidence:{...evidence,amountSatang:30024}}).reason,"AMOUNT_MISMATCH");
 for(const time of [start-1,now+1,request.expiresAtMs])
  assert.equal(run({evidence:{...evidence,occurredAtMs:time}}).eligible,false);
 assert.equal(run({now:request.expiresAtMs}).eligible,false);
 assert.equal(run({request:{...request,status:"canceled"}}).eligible,false);
});
test("claims and ledger preflight fail closed for reused reference and invalid holds",()=>{
 const claim=run({}).claimIds[0];
 for(const patch of [{existingClaimIds:[claim]},{existingTopup:true},{existingLedger:true},{existingClaimIds:null},
 {hold:{...hold,tenantId:"another-tenant"}},{hold:null},{wallet:{balance:1.001,currency:"THB"}},{wallet:{balance:"1000",currency:"THB"}},
 {evidence:{...evidence,bankReferenceId:"",bankTransactionId:""}},
 {evidence:{...evidence,bankReferenceId:{id:"invalid"}}}]){
  const v=run(patch);assert.equal(v.eligible,false);assert.equal(v.postedToRealWallet,false);
 }
});
