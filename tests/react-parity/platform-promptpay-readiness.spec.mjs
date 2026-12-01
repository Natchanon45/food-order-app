import test from "node:test";
import assert from "node:assert/strict";
import {describePlatformPromptPayReadiness as check} from "../../react-app/src/data/platformPromptPayReadiness.mjs";
const now=Date.parse("2026-11-26T03:00:00Z");
const receiver={storageReady:true,paymentRoutingEnabled:false,configured:true,revision:1,
 receiver:{promptPayType:"phone",promptPayId:"0000000000"}};
const device={enabled:true,connected:true,expiresAt:new Date(now+60000).toISOString(),lastTestAt:new Date(now-1000).toISOString()};
const pairing={ok:true,scope:"platform",mode:"pairing_only",notificationEnabled:false,paymentRoutingEnabled:false,paymentVerified:false,
 receiver:{ready:true,confirmed:true},devices:[device]};
test("pairing_only mode never authorizes payment",()=>{
 const v=check(receiver,pairing,now);
 assert.deepEqual(v,{bankConfigured:true,aliasConfigured:true,accountConfirmed:true,devicePaired:true,connectionTested:true,paymentChannelReady:false,payable:false});
 assert.equal(JSON.stringify(v).includes("0000000000"),false);
});
test("notification_uat mode reports ready when receiver confirmed and device paired",()=>{
 const livePairing={...pairing,mode:"notification_uat",notificationEnabled:true,notices:[{id:"n1"}]};
 const saved={configured:true,selectedMethod:"bank_transfer",revision:1};
 const v=check(receiver,livePairing,now,saved);
 assert.deepEqual(v,{bankConfigured:true,aliasConfigured:true,accountConfirmed:true,devicePaired:true,connectionTested:true,paymentChannelReady:true,payable:true});
 const unsaved=check(receiver,livePairing,now,{configured:false,selectedMethod:"legacy",revision:0});
 assert.equal(unsaved.paymentChannelReady,true);
 assert.equal(unsaved.payable,false);
});
test("expired device and absent alias remain incomplete",()=>{
 const v=check({...receiver,receiver:{}},{...pairing,devices:[{...device,expiresAt:new Date(now).toISOString()}]},now);
 assert.equal(v.aliasConfigured,false);assert.equal(v.devicePaired,false);assert.equal(v.connectionTested,false);
});
test("unknown, other scope, malformed and contradictory capability response fail closed",()=>{
 for(const p of [null,{...pairing,scope:"tenant"},{...pairing,notificationEnabled:true},{...pairing,devices:[{}]}]){
  const v=check(null,p,now);
  assert.equal(v.bankConfigured,null);assert.equal(v.devicePaired,null);assert.equal(v.paymentChannelReady,false);
 }
});
