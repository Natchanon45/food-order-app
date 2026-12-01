import test from "node:test";
import assert from "node:assert/strict";
import { walletNoticeKind } from "../../react-app/src/data/platformWalletNoticePolicy.mjs";
import telegram from "../../functions/platform-telegram-finance-events.js";
const events=telegram._privateForTests;
const today="2026-11-27";
const dateKey=value=>typeof value==="string"?value.slice(0,10):"";
const classify=(item)=>walletNoticeKind(item,today,dateKey);
test("wallet badge includes pending and reviewed today without miscounting old or unsettled approvals",()=>{
 assert.equal(classify({status:"pending"}),"pending");
 assert.equal(classify({status:"approved",reviewedAt:today,walletTransactionId:"ledger-id"}),"approvedToday");
 assert.equal(classify({status:"approved",reviewedAt:today}),"");
 assert.equal(classify({status:"rejected",reviewedAt:today}),"rejectedToday");
 assert.equal(classify({status:"rejected",reviewedAt:"2026-11-26"}),"");
 assert.equal(classify({status:"approved",reviewedAt:today,walletTransactionId:"ledger-id",verificationProvider:"slip2go",verificationStatus:"matched"}),"autoApprovedToday");
});
test("existing committed wallet outcomes give consistent Telegram and PG Notify labels with stable event keys",()=>{
 const params={tenantId:"pilot-shop",receiptId:"topup-test-001"};
 const row={status:"pending",amount:100,verificationProvider:"slip2go",verificationStatus:"mismatch",destination:{accountNumber:"NEVER_SHARE_ACCOUNT"}};
 const first=events.classifyChange("wallet_topup",params,null,row);
 const retry=events.classifyChange("wallet_topup",params,null,row);
 assert.equal(first.id,retry.id);
 assert.equal(first.outcome,"provider_rejected");
 assert.match(first.text,/ยอดเงินไม่ตรงกับคำขอ/);
 assert.match(events.walletNoticeBody(first),/ยอดเงินไม่ตรงกับคำขอ/);
 assert.doesNotMatch(events.walletNoticeBody(first),/100|pilot-shop|topup-test-001|NEVER_SHARE/);
 assert.equal(events.classifyChange("wallet_topup",params,row,row),null);
 const accepted=events.classifyChange("wallet_topup",params,null,{status:"approved",amount:100,reviewedBy:"system:slip2go",verificationProvider:"slip2go",verificationStatus:"matched",ocr:{amountMatched:true}});
 assert.equal(accepted.outcome,"verified");
 assert.match(events.walletNoticeBody(accepted),/บันทึกเครดิตแล้ว/);
 const rejected=events.classifyChange("wallet_topup",params,row,{...row,status:"rejected",reviewedBy:"superadmin"});
 assert.equal(rejected.outcome,"admin_rejected");
 assert.match(events.walletNoticeBody(rejected),/ปฏิเสธคำขอแล้ว/);
 assert.notEqual(rejected.id,first.id);
 assert.match(events.walletNoticeBody({channel:"delivery_share",outcome:"manual_review"}),/Superadmin/);
});

import notify from "../../functions/lk-shop-notifications.js";
function pushFixture(){
 const rows=new Map([
  ["lkShopDevices/pilot-device",{enabled:true,scope:"platform",tenantId:"global",purpose:"superadmin_slip_manual",fcmToken:"abc1234567:DEFGHIJKLMNOPQRSTUV"}],
  ["lkShopDevices/pilot-device/notices/"+"a".repeat(64),{purpose:"superadmin_slip_manual",tenantId:"global",sequence:1}]
 ]);
 const snapshot=path=>({data:()=>rows.has(path)?{...rows.get(path)}:undefined});
 const update=(path,patch)=>{assert.ok(rows.has(path));rows.set(path,{...rows.get(path),...patch});};
 const ref=path=>({path,doc:n=>ref(path+"/"+n),collection:n=>ref(path+"/"+n),
  get:async()=>snapshot(path),update:async patch=>update(path,patch)});
 let queue=Promise.resolve();
 const db={collection:ref,runTransaction(fn){
  const result=queue.then(async()=>{
   const writes=[];
   const output=await fn({get:async r=>snapshot(r.path),update:(r,p)=>writes.push([r.path,p])});
   for(const [path,patch] of writes)update(path,patch);
   return output;
  });
  queue=result.catch(()=>{});
  return result;
 }};
 return {db,rows,noticePath:"lkShopDevices/pilot-device/notices/"+"a".repeat(64)};
}
test("platform finance push dispatch claims once and retains inbox on ambiguous delivery",async()=>{
 for(const fail of [false,true]){
  const {db,rows,noticePath}=pushFixture();
  let calls=0;
  const options={pilot:true,push:true,messaging:{send:async msg=>{
   calls++;assert.equal(msg.data.eventId,"1");if(fail)throw Error("fixture FCM failure");
  }}};
  const send=()=>notify._privateForTests.sendPush(db,"pilot-device","a".repeat(64),options);
  const results=await Promise.all([send(),send(),send()]);
  assert.equal(calls,1);
  assert.equal(results.filter(r=>r.reason==="PUSH_ALREADY_ATTEMPTED").length,2);
  assert.equal(rows.get(noticePath).pushDispatchStatus,fail?"unconfirmed":"sent");
  assert.equal(rows.get(noticePath).sequence,1);
  assert.equal((await send()).reason,"PUSH_ALREADY_ATTEMPTED");
  assert.equal(calls,1);
 }
});
