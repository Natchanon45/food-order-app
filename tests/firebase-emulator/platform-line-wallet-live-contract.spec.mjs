import test,{after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
const project="demo-penguin-m7-journal";
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8187")throw Error("LOCAL_DEMO_ONLY");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const app=initializeApp({projectId:project}),db=getFirestore(app);
const fn=require("./platform-connect-pairing"),topup=require("./platform-promptpay-wallet-topup").platformPromptPayWalletTopup;
const receiverPolicy=require("./platform-connect-receiver-policy");
after(async()=>{await db.terminate();await deleteApp(app);});
async function http(name,token,body){
 const res={set:()=>res,status:n=>{res.code=n;return res;},json:value=>{res.data=value;return res;}};
 await fn[name]({method:body?"POST":"GET",body,rawBody:body?Buffer.from(JSON.stringify(body)):undefined,get:k=>k==="authorization"?"Bearer "+token:k==="content-type"?"application/json":""},res);return res;
}
test("actual PG Connect HTTP handler: wrong receiver, credit once, cross-device duplicate, cancel hold",async()=>{
 const n=randomUUID(),tenantId="fixture-"+n,owner={uid:"owner-"+n},admin={uid:"admin-"+n},tenant=db.collection("tenants").doc(tenantId);
 const priv=db.collection("platformPrivateSettings"),root=priv.doc("connectPairingUatV1"),receiver=priv.doc("receiptReceiver");
 const wallet=tenant.collection("settings").doc("lalamoveWallet");
 await Promise.all([tenant.set({active:true}),wallet.set({balance:1000,currency:"THB"}),tenant.collection("settings").doc("lalamove").set({accountMode:"fod_central",fodCentralApproved:true}),
  db.collection("users").doc(owner.uid).set({active:true,role:"owner",tenantId}),db.collection("users").doc(admin.uid).set({active:true,role:"super_admin"}),
  receiver.set({revision:1,receiver:{accountType:"01014",accountNameTH:"Synthetic",accountNumber:"0000000123",promptPayType:"phone",promptPayId:"0000000000"}}),
  priv.doc("paymentCollection").set({configured:true,selectedMethod:"bank_transfer"})]);
 const cur=receiverPolicy.receiver(await receiver.get(),"platform");
 await root.set({receiverBinding:{confirmed:true,revision:cur.revision}});
 await assert.rejects(topup.run({auth:owner,data:{action:"create",amount:"300.00"}}),e=>e.message==="PLATFORM_QR_PAYMENT_NOT_READY");
 assert.equal((await topup.run({auth:owner,data:{action:"read"}})).available,false);
 const pair=()=>fn.createPlatformConnectPairing.run({auth:admin,data:{scope:"platform",label:"Fixture"}});
 const a=await pair(),b=await pair();
 for(const p of [a,b])assert.equal((await http("platformConnectDeviceStatus",p.pairingToken)).code,200);
 const create=(amount,referenceId=randomUUID())=>topup.run({auth:owner,data:{action:"create",amount,referenceId}});
 assert.equal((await topup.run({auth:owner,data:{action:"read"}})).available,true);
 // A foreign-purpose hold must never be overwritten or credited as Wallet.
 const hold=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-30200");
 await hold.set({purpose:"m7_invoice",status:"observed",referenceId:randomUUID(),tenantId,
  currency:"THB",amountSatang:30200,expiresAtMs:Date.now()-1,blockedUntilMs:Date.now()+60000});
 await assert.rejects(create("302.00"),e=>e.code==="failed-precondition");
 const request=(await create("300.00")).item,id=request.id;
 const payload=(extra={})=>({eventId:"a".repeat(64),source:"line_scb_connect",appPackage:"jp.naver.line.android",amount:"300.00",receiverSuffix:"X-0123",bankDisplayTime:new Date().toISOString(),deviceObservedAt:new Date().toISOString(),...extra});
 const send=(p,item)=>http("platformConnectDeviceNotifications",p.pairingToken,item);
 const wrong=await send(a,payload({eventId:"b".repeat(64),receiverSuffix:"X-9876"}));assert.equal(wrong.code,200);assert.equal(wrong.data.matchedTopup,false);
 assert.equal((await wallet.get()).data().balance,1000);
 const good=payload(),results=await Promise.all([send(a,good),send(b,{...good,eventId:"c".repeat(64)})]);
 assert.equal(results.filter(x=>x.data.matchedTopup===true).length,1,JSON.stringify(results.map(x=>x.data)));
 assert.equal((await wallet.get()).data().balance,1300);
 const rec=(await tenant.collection("lalamoveWalletTopups").doc(id).get()).data();
 assert.equal(rec.paymentVerified,false);assert.equal(rec.trustLevel,"observed_not_bank_signed");
 assert.equal((await tenant.collection("lalamoveWalletTransactions").get()).size,1);
 await assert.rejects(create("300.00"),e=>e.code==="failed-precondition");
 const c=(await create("301.00")).item;
 await topup.run({auth:owner,data:{action:"cancel",referenceId:c.id}});
 await assert.rejects(create("301.00"),e=>e.code==="failed-precondition");
 assert.equal((await send(a,payload({eventId:"d".repeat(64),amount:"301.00"}))).data.matchedTopup,false);
 assert.equal((await wallet.get()).data().balance,1300);
});
