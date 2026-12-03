import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {witness,walletCandidate}=require("./platform-line-match-policy");
const now=Date.parse("2026-12-03T03:00:45Z");
const current={ready:true,revision:"a".repeat(64),bankCode:"scb",accountLast4:"0123"};
const notice={source:"line_scb_connect",appPackage:"jp.naver.line.android",receiverSuffix:"X-0123",amountSatang:30000,timeBasis:"bank_display_time",bankMs:now-45000,observedMs:now-1000};
const receiver={revision:1,accountType:"01014",bankCode:"scb",accountNumber:"0000000123",accountName:"Fixture",promptPayType:"phone",promptPayId:"0000000000",promptPayReady:true};
const r={id:"fixture",referenceId:"fixture",tenantId:"tenant",status:"pending",currency:"THB",amountSatang:30000,receiver,createdAtMs:now-20000,expiresAtMs:now+60000};
const h={status:"reserved",tenantId:r.tenantId,referenceId:r.id,amountSatang:r.amountSatang,currency:r.currency,expiresAtMs:r.expiresAtMs};
const base={witness:witness(notice,current,true,now),request:r,hold:h,receiver,collection:{configured:true,selectedMethod:"bank_transfer"},activeRef:r.id,tenant:{active:true},settings:{accountMode:"fod_central",fodCentralApproved:true},wallet:{currency:"THB",balance:1000},now};
test("source-style LINE witness accepts SCB minute overlap, rejects stale and wrong recipient, no bank signature",()=>{
 const w=base.witness;assert.ok(w);assert.equal(w.paymentVerified,false);assert.equal(w.trustLevel,"observed_not_bank_signed");
 assert.equal(w.fingerprint,witness({...notice,eventId:"other-device"},current,true,now).fingerprint);
 for(const patch of [{appPackage:"com.example.other"},{source:"bank_scb_easy"},{receiverSuffix:"X-1234"},{observedMs:now-120000},{bankMs:now-400000},{source:"line_kbank_live"}])
  assert.equal(witness({...notice,...patch},current,true,now),null);
 assert.equal(witness(notice,current,false,now),null);
 assert.equal(witness({...notice,timeBasis:"device_observed_only",bankMs:now-40000,observedMs:now-40000},current,true,now),null);
});
test("wallet match must be bound to pending request, active tenant, approved account and rail, exact balance",()=>{
 assert.deepEqual(walletCandidate(base),{balanceBefore:1000,balanceAfter:1300,amount:300});
 for(const patch of [{request:{...r,status:"expired"}},{request:{...r,createdAtMs:now}},{receiver:{...receiver,revision:2}},{hold:{...h,amountSatang:29999}},{now:r.expiresAtMs},{activeRef:"another"},{wallet:{currency:"THB",balance:1.001}},{wallet:null},{collection:{configured:true,selectedMethod:"stripe"}},{tenant:{active:false}}])
  assert.equal(walletCandidate({...base,...patch}),null);
});
test("hosting legacy aliases use deployed PG Connect routes; unmatched notices never enter ledger writer",()=>{
 const config=JSON.parse(readFileSync("firebase.json","utf8"));
 const find=p=>config.hosting.rewrites.find(r=>r.source===p).function.functionId;
 assert.equal(find("/api/companion/device/status"),find("/api/platform/connect/device/status"));
 assert.equal(find("/api/companion/notifications"),find("/api/platform/connect/device/notifications"));
 const s=readFileSync("functions/platform-connect-pairing.js","utf8");
 assert.match(s,/noticeFingerprintsV1/);assert.match(s,/if\(decision\)\{/);
 assert.match(s,/paymentVerified:false,trustLevel:witness.trustLevel/);
});
