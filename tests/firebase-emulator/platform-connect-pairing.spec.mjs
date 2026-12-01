import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID,createHash} from "node:crypto";
const project="demo-penguin-hybrid";
if(process.env.GCLOUD_PROJECT!==project||!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||""))throw Error("LOCAL_DEMO_FIRESTORE_REQUIRED");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp}=require("firebase-admin/app"),{getFirestore}=require("firebase-admin/firestore");
initializeApp({projectId:project});
const db=getFirestore(),fn=require("./platform-connect-pairing");
const uid="connect-test-"+randomUUID(),other="connect-test-"+randomUUID(),auth={uid};
const root=db.collection("platformPrivateSettings").doc("connectPairingUatV1");
const http=async(name,method,token,body)=>{
 const response={set:()=>response,status:n=>{response.code=n;return response;},json:value=>{response.data=value;return response;}};
 await fn[name]({method,body,get:key=>key==="authorization"?"Bearer "+token:""},response);
 return response;
};
test("isolated Firestore central pairing: authorization, three slots, check, self-unpair and admin revoke",async()=>{
 await db.collection("users").doc(uid).set({role:"super_admin",active:true});
 await db.collection("users").doc(other).set({role:"owner",active:true});
 await assert.rejects(fn.getPlatformConnectPairing.run({data:{}}),{code:"unauthenticated"});
 await assert.rejects(fn.createPlatformConnectPairing.run({auth:{uid:other},data:{label:"Demo"}}),{code:"permission-denied"});
 const results=await Promise.allSettled(Array.from({length:4},(_,i)=>fn.createPlatformConnectPairing.run({auth,data:{label:"Fixture "+i}})));
 const pairs=results.filter(x=>x.status==="fulfilled").map(x=>x.value);
 assert.equal(pairs.length,3,results.filter(x=>x.status==="rejected").map(x=>String(x.reason?.code)+":"+String(x.reason?.message)).join("; "));
 const p=pairs[0],hash=createHash("sha256").update(p.pairingToken).digest("hex");
 const listing=await fn.getPlatformConnectPairing.run({auth,data:{}});
 assert.equal(listing.devices.length,3);assert.equal(listing.notificationEnabled,true);
 assert.equal(JSON.stringify(listing).includes(p.pairingToken),false);
 assert.equal(JSON.stringify(listing).includes(hash),false);
 assert.equal((await root.collection("keys").doc(hash).get()).exists,true);
 const check=await http("platformConnectDeviceStatus","GET",p.pairingToken);
 assert.equal(check.code,200);assert.equal(check.data.connected,true);assert.equal(check.data.tenantId,null);assert.equal(check.data.paymentVerified,false);
 assert.equal((await fn.getPlatformConnectPairing.run({auth,data:{}})).devices.find(d=>d.id===p.deviceId).connected,true);
 assert.equal((await http("platformConnectDeviceStatus","POST",p.pairingToken)).code,405);
 assert.equal((await http("platformConnectDeviceUnpair","POST",p.pairingToken)).code,200);
 assert.equal((await http("platformConnectDeviceStatus","GET",p.pairingToken)).code,401);
 assert.equal((await root.collection("keys").doc(hash).get()).exists,false);
 await fn.revokePlatformConnectPairing.run({auth,data:{deviceId:pairs[1].deviceId}});
 assert.equal((await http("platformConnectDeviceStatus","GET",pairs[1].pairingToken)).code,401);
 assert.equal((await fn.getPlatformConnectPairing.run({auth,data:{}})).devices.length,1);
});

test("same device API accepts isolated merchant pairing and preserves platform scope",async()=>{
 const ids=[randomUUID(),randomUUID()],users=ids.map(id=>({uid:"owner-"+id}));
 for(let i=0;i<2;i++){
  await db.collection("tenants").doc(ids[i]).set({active:true});
  await db.collection("users").doc(users[i].uid).set({role:i===0?"admin":"owner",active:true,tenantId:ids[i]});
 }
 const call=(name,i,data={})=>fn[name].run({auth:users[i],data:{scope:"tenant",...data}});
 const pair=await call("createPlatformConnectPairing",0,{label:"Merchant fixture"});
 assert.equal(pair.scope,"tenant");assert.equal(pair.notificationEnabled,true);
 assert.equal((await call("getPlatformConnectPairing",0)).devices.length,1);
 assert.equal((await call("getPlatformConnectPairing",1)).devices.length,0);
 assert.equal((await fn.getPlatformConnectPairing.run({auth,data:{}})).devices.some(d=>d.id===pair.deviceId),false);
 const connected=await http("platformConnectDeviceStatus","GET",pair.pairingToken);
 assert.equal(connected.code,200);assert.equal(connected.data.scope,"tenant");assert.equal(connected.data.tenantId,ids[0]);assert.equal(connected.data.paymentVerified,false);
 assert.equal((await call("getPlatformConnectPairing",0)).devices[0].connected,true);
 assert.equal((await http("platformConnectDeviceUnpair","POST",pair.pairingToken)).code,200);
 assert.equal((await http("platformConnectDeviceStatus","GET",pair.pairingToken)).code,401);
});

test("synthetic device test is scoped, idempotent, rate limited, and revoked with pairing",async()=>{
 const id=randomUUID(),owner={uid:"test-"+id};
 await db.collection("tenants").doc(id).set({active:true});
 await db.collection("users").doc(owner.uid).set({role:"owner",active:true,tenantId:id});
 const pair=await fn.createPlatformConnectPairing.run({auth:owner,data:{scope:"tenant",label:"Test phone"}});
 const event={testId:randomUUID(),message:"hello world"};
 const send=body=>http("platformConnectDeviceTest","POST",pair.pairingToken,body);
 assert.equal((await send(event)).code,409);
 assert.equal((await http("platformConnectDeviceStatus","GET",pair.pairingToken)).code,200);
 assert.equal((await send({...event,amount:"100"})).code,422);
 assert.equal((await send({...event,message:"other"})).code,422);
 const receipt=await send(event);
 assert.equal(receipt.code,200);assert.equal(receipt.data.testReceived,true);assert.equal(receipt.data.testMessage,"hello world");
 assert.equal(receipt.data.paymentVerified,false);assert.equal(receipt.data.notificationEnabled,true);
 assert.equal((await send(event)).data.duplicate,true);
 assert.equal((await send({testId:event.testId})).code,409);
 assert.equal((await send({testId:randomUUID()})).code,429);
 const mine=await fn.getPlatformConnectPairing.run({auth:owner,data:{scope:"tenant"}});
 assert.ok(mine.devices[0].lastTestAt);
 assert.equal(mine.devices[0].lastTestMessage,"hello world");
 assert.equal(JSON.stringify(mine).includes(event.testId),false);
 const central=await fn.getPlatformConnectPairing.run({auth,data:{}});
 assert.equal(central.devices.some(d=>d.id===pair.deviceId),false);
 await http("platformConnectDeviceUnpair","POST",pair.pairingToken);
 assert.equal((await send(event)).code,401);
});

test("receiver confirmation uses canonical scope and exact saved account revision",async()=>{
 const tenantId=randomUUID(),owner={uid:"receiver-"+tenantId};
 await db.collection("tenants").doc(tenantId).set({active:true});
 await db.collection("users").doc(owner.uid).set({role:"owner",active:true,tenantId});
 const store=db.collection("tenants").doc(tenantId).collection("settings").doc("store");
 await store.set({bankName:"SCB",bankAccountNumber:"1234567890",bankAccountName:"Synthetic shop"});
 const get=()=>fn.getPlatformConnectPairing.run({auth:owner,data:{scope:"tenant"}});
 const confirm=(confirmed,version)=>fn.confirmPlatformConnectReceiver.run({auth:owner,data:{scope:"tenant",confirmed,version}});
 const initial=(await get()).receiver;
 assert.equal(initial.ready,true);assert.equal(initial.confirmed,false);
 assert.equal(initial.accountLast4,"7890");assert.equal(initial.bankCode,"scb");
 assert.equal(JSON.stringify(initial).includes("1234567890"),false);
 assert.equal(Object.hasOwn(initial,"revision"),false);
 await assert.rejects(confirm(true,"1.0"),{code:"failed-precondition"});
 const result=await confirm(true,initial.version);
 assert.equal(result.receiver.confirmed,true);assert.equal(result.notificationEnabled,true);
 assert.equal((await get()).receiver.confirmed,true);
 await store.update({bankAccountNumber:"1234567891"});
 const changed=(await get()).receiver;
 assert.equal(changed.confirmed,false);assert.equal(changed.requiresReconfirmation,true);
 await assert.rejects(confirm(true,initial.version),{code:"failed-precondition"});
 assert.equal((await confirm(true,changed.version)).receiver.confirmed,true);
 assert.equal((await confirm(false,"")).receiver.confirmed,false);
 await assert.rejects(fn.confirmPlatformConnectReceiver.run({auth:owner,data:{scope:"platform",confirmed:false}}),{code:"permission-denied"});
 const central=db.collection("platformPrivateSettings").doc("receiptReceiver");
 await central.set({revision:1,receiver:{accountType:"01014",accountNumber:"1112223334",accountNameTH:"Synthetic central"}});
 const c=(await fn.getPlatformConnectPairing.run({auth,data:{}})).receiver;
 assert.equal(c.accountLast4,"3334");assert.equal(c.confirmed,false);
 assert.equal((await fn.confirmPlatformConnectReceiver.run({auth,data:{confirmed:true,version:c.version}})).receiver.confirmed,true);
 assert.equal((await get()).receiver.confirmed,false);
});

test("platformConnectDeviceNotifications accepts structured financial event and returns noticeId", async () => {
  const pair = await fn.createPlatformConnectPairing.run({auth, data: {label: "Notice tester"}});
  const token = pair.pairingToken;
  await http("platformConnectDeviceStatus", "GET", token);

  const nowIso = new Date().toISOString();
  const event = {
    eventId: "a".repeat(64),
    source: "bank_scb_easy",
    appPackage: "com.scb.phone",
    amount: "150.00",
    receiverSuffix: "X-1234",
    bankDisplayTime: nowIso,
    deviceObservedAt: nowIso
  };

  const postNotice = body => http("platformConnectDeviceNotifications", "POST", token, body);
  const res = await postNotice(event);
  assert.equal(res.code, 200);
  assert.equal(res.data.stored, true);
  assert.equal(res.data.duplicate, false);
  assert.equal(res.data.paymentVerified, false);
  assert.ok(res.data.noticeId);

  // Duplicate check
  const dup = await postNotice(event);
  assert.equal(dup.code, 200);
  assert.equal(dup.data.stored, false);
  assert.equal(dup.data.duplicate, true);

  // Raw notification rejected
  const raw = await postNotice({kind: "raw_notification", eventId: "b".repeat(64)});
  assert.equal(raw.code, 422);

  // Verify stored in notices
  const listing = await fn.getPlatformConnectPairing.run({auth, data: {}});
  assert.ok(listing.notices.length > 0);
  assert.equal(listing.notices[0].amountSatang, 15000);
  assert.equal(listing.notices[0].receiverSuffix, "X-1234");
});
