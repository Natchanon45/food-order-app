import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const P=require("../../functions/merchant-companion-observer")._test;
const tenant="tenant-test",id="a".repeat(64),ms=Date.parse("2026-12-01T04:00:00Z");
const row={id,tenantId:tenant,scope:"tenant",deviceId:"device-a",source:"line_scb_connect",amountSatang:40700,receiverSuffix:"X-1677",bankMs:ms,observedMs:ms+1000,receivedMs:ms+2000,timeBasis:"device_observed_only"};
test("partial LINE is not shown as bank time, cashier proof is separate",()=>{
 const n=P.projectNotice(row,new Set([id]));
 assert.equal(n.bankTimeUTC,null);assert.equal(n.deviceObservedUTC,new Date(ms+1000).toISOString());
 assert.equal(n.cashierPaymentConfirmed,true);assert.equal(n.paymentVerified,false);
 assert.equal(P.projectNotice({...row,scope:"platform"},new Set()),null);
 assert.equal(P.projectNotice({...row,timeBasis:"bank_display_time"},new Set()).bankTimeUTC,new Date(ms).toISOString());
});
test("cashier badge requires same tenant, persisted paid order and matching audit",()=>{
 const o={id:"order1",tenantId:tenant,paymentStatus:"paid",cashierManualBankReceiptAttested:true,bankManualReview:{notificationId:id},companionKitchenRelease:{notificationId:id}};
 const a={id:o.id,orderId:o.id,tenantId:tenant,status:"reconciled",source:"cashier_confirmed_bank_receipt",bankReceiptConfirmed:true,notificationId:id};
 assert.deepEqual([...P.confirmedNoticeIds([o],[a],tenant)],[id]);
 assert.equal(P.confirmedNoticeIds([{...o,paymentStatus:"pending_verification"}],[a],tenant).size,0);
 assert.equal(P.confirmedNoticeIds([o],[{...a,tenantId:"other"}],tenant).size,0);
});
test("only real bank-observation inbox rows, same role grouping, missing push proof remains unknown",()=>{
 const n={id,tenantId:tenant,purpose:"cashier_delivery",eventKind:"uat_kitchen",body:"actual stored text",createdAtMs:ms,pushDispatchStatus:"sent"};
 const g=P.groupInbox([n,{...n,pushDispatchStatus:undefined},{...n,tenantId:"other"},{...n,eventKind:"paid"}],tenant);
 assert.equal(g.length,1);assert.equal(g[0].recipientDevices,2);assert.equal(g[0].pushSent,null);assert.equal(g[0].body,n.body);
 assert.equal(P.groupInbox([n,n],tenant)[0].pushSent,2);
});
test("reject unauthenticated, cross-tenant overrides and staff before reading merchant data",async()=>{
 await assert.rejects(P.observe(null,{}),/Authentication/);
 await assert.rejects(P.observe(null,{auth:{uid:"a"},data:{tenantId:"other"}}),/No tenant override/);
 const db={collection:name=>{assert.equal(name,"users");return {doc:()=>({get:async()=>({data:()=>({active:true,role:"cashier",tenantId:tenant})})})}}};
 await assert.rejects(P.observe(db,{auth:{uid:"a"},data:{}}),/Owner required/);
});
test("read endpoint cannot mutate payments or notifications",()=>{
 const source=readFileSync("functions/merchant-companion-observer.js","utf8");
 assert.doesNotMatch(source,/\.(update|create|delete|runTransaction)\(/);
 assert.match(source,/connectPairingUatV1/);
});
