import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import schema from "../../functions/platform-receiver-schema.js";
import pairing from "../../functions/platform-connect-receiver-policy.js";
import request from "../../functions/platform-promptpay-wallet-request-policy.js";
const base={revision:2,receiver:{accountType:"01014",accountNumber:"0000000000",accountNameTH:"fixture only",promptPayType:"phone",promptPayId:"0000000000"}};
const snap=data=>({data:()=>data,updateTime:{seconds:100,nanoseconds:23}});
test("one central bank schema; stable existing confirmation fingerprint and request snapshot",()=>{
 const account=schema.readCentralReceiver(base);
 const current=pairing.receiver(snap(base),"platform");
 assert.equal(current.ready,true);
 assert.equal(current.bankCode,account.bankCode);
 assert.equal(current.accountLast4,account.accountNumber.slice(-4));
 const oldDigest=createHash("sha256").update(JSON.stringify(["pg-connect-receiver-v1","platform","100.23","scb","0000000000","fixture only"])).digest("hex");
 assert.equal(current.revision,oldDigest);
 assert.equal(request.receiverSnapshot(base).accountNumber,account.accountNumber);
 const view=pairing.view(current,{confirmed:true,revision:oldDigest});
 assert.equal(view.confirmed,true);assert.equal(view.notificationEnabled,false);assert.equal(view.paymentVerified,false);
 assert.equal(JSON.stringify(view).includes("0000000000"),false);
});
test("bank-only setup can be confirmed, but absent PromptPay alias cannot issue a request",()=>{
 const noAlias={...base,receiver:{...base.receiver,promptPayType:"",promptPayId:""}};
 assert.equal(pairing.receiver(snap(noAlias),"platform").ready,true);
 assert.throws(()=>request.receiverSnapshot(noAlias),/RECEIVER_NOT_READY/);
});
test("both reject malformed revision, unsupported bank and short account; no payment readiness implied",()=>{
 for(const config of [{...base,revision:0},{...base,receiver:{...base.receiver,accountType:"01999"}},
  {...base,receiver:{...base.receiver,accountNumber:"1234"}},
  {...base,receiver:{...base.receiver,accountNameTH:" "}}]){
  assert.equal(pairing.receiver(snap(config),"platform").ready,false);
  assert.throws(()=>request.receiverSnapshot(config),/RECEIVER_NOT_READY/);
 }
});
test("receiver revision change invalidates prior confirmation",()=>{
 const before=pairing.receiver(snap(base),"platform");
 const after=pairing.receiver({...snap({...base,revision:3}),updateTime:{seconds:101,nanoseconds:1}},"platform");
 const v=pairing.view(after,{confirmed:true,revision:before.revision});
 assert.equal(v.confirmed,false);assert.equal(v.requiresReconfirmation,true);
});
