import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {resolve} from "node:path";
import {createRequire} from "node:module";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

// Read-only customer display acceptance. Only synthetic merchandise and
// inert QR text in a local, explicitly selected demo Firebase project.
const project="demo-penguin-hybrid";
if(process.env.GCLOUD_PROJECT!==project||
 process.env.FIREBASE_AUTH_EMULATOR_HOST!=="127.0.0.1:9099"||
 process.env.FIRESTORE_EMULATOR_HOST!=="127.0.0.1:8189"||
 process.env.VITE_USE_FIREBASE_EMULATORS!=="true"||
 process.env.VITE_HYBRID_DEMO_PAYMENT_E2E!=="true"||
 process.env.VITE_DEMO_FIRESTORE_EMULATOR_PORT!=="8189")
 throw Error("CUSTOMER_DISPLAY_READ_DEMO_ONLY");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getAuth}=require("firebase-admin/auth");
const {getFirestore,Timestamp}=require("firebase-admin/firestore");
const id=randomUUID().slice(0,10),displayId="main-register";
const a="display-retail-"+id,b="display-other-"+id;
const app=initializeApp({projectId:project}),auth=getAuth(app),db=getFirestore(app);
const password="DemoDisplayOnly123!";
const stamp=Timestamp.fromDate(new Date("2026-11-26T05:34:00Z"));
async function tenant(tenantId,uid){
 const email=uid+"@example.test";
 await auth.createUser({uid,email,password,emailVerified:true});
 await db.collection("tenants").doc(tenantId).set({id:tenantId,slug:tenantId,name:"Fixture retail",
  businessType:"retail",businessUnits:["retail_pos"],active:true,ownerUid:uid,ownerEmail:email,
  subscriptionStatus:"active",subscriptionExpiresAt:"2028-11-25T00:00:00Z"});
 await db.collection("users").doc(uid).set({uid,email,active:true,role:"owner",tenantId,businessUnits:["retail_pos"]});
 return email;
}
async function cashier(tenantId,uid){
 const email=uid+"@example.test";
 await auth.createUser({uid,email,password,emailVerified:true});
 await db.collection("users").doc(uid).set({uid,email,active:true,role:"cashier",tenantId,businessUnits:["retail_pos"]});
 return email;
}
function row(tenantId,name,total){
 return {id:displayId,tenantId,shopId:tenantId,displayId,registerId:displayId,status:"editing",
  customerDisplayName:"Demo customer",customerDisplayPhone:"",
  items:[{id:"demo-item",name,qty:1,total}],itemCount:1,subtotal:total,discount:0,
  beforeVat:total,vatMode:"none",vatAmount:0,total,updatedAt:stamp,paymentQr:{
   tenantId,displayId,registerId:displayId,method:"promptpay",amount:total,
   accountName:"Inert display fixture",payload:"NONPAYABLE-DISPLAY-FIXTURE-"+total,
  }};
}
async function connect(browser,origin,email,width){
 const context=await browser.newContext({viewport:{width,height:900},timezoneId:"UTC",reducedMotion:"reduce"});
 const page=await context.newPage(),errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/*",route=>new URL(route.request().url()).hostname==="127.0.0.1"?route.continue():route.abort());
 const target="/pos/customer-display?displayId="+displayId;
 await page.goto(origin+"/login?next="+encodeURIComponent(target));
 await page.locator("#email").waitFor({timeout:25000});
 await page.locator("#email").fill(email);
 await page.locator("#password").fill(password);
 await page.locator("#loginForm button[type=submit]").click();
 try{
  await page.locator("#grandTotal").waitFor({timeout:30000});
 }catch(e){console.error("DISPLAY_DIAG",JSON.stringify({url:page.url(),body:(await page.locator("body").innerText()).slice(0,1500),errors}));await context.close();throw e;}
 return {context,page,errors};
}
const total=async(page,expected)=>page.waitForFunction(value=>document.querySelector("#grandTotal")?.textContent.trim()===value,expected,{timeout:20000});
test("Signed cashier display adapter and customer readers: Firebase metadata, tenant isolation, offline and reconnect", {timeout:150000},async()=>{
 let vite,browser;const active=[];
 try{
  const [emailA,emailB]=await Promise.all([tenant(a,"owner-a-"+id),tenant(b,"owner-b-"+id)]);
  const emailCashier=await cashier(a,"cashier-a-"+id);
 const ref=db.collection("tenants").doc(a).collection("customerDisplays").doc(displayId);
  const other=db.collection("tenants").doc(b).collection("customerDisplays").doc(displayId);
  await Promise.all([ref.set(row(a,"First display item",99)),other.set(row(b,"Other shop item",67))]);
  vite=await createServer({configFile:false,root:resolve("react-app"),plugins:[react()],
   resolve:{alias:[{find:"@",replacement:resolve("react-app/src")}]},
   publicDir:resolve("public"),server:{host:"127.0.0.1",port:0},clearScreen:false});
  await vite.listen();
  const origin="http://127.0.0.1:"+vite.httpServer.address().port;
  browser=await chromium.launch({channel:"chrome",headless:true});
  const first=await connect(browser,origin,emailA,390);active.push(first.context);
  const second=await connect(browser,origin,emailCashier,1440);active.push(second.context);
  const isolated=await connect(browser,origin,emailB,390);active.push(isolated.context);
  const p=first.page,q=second.page,r=isolated.page;
  await Promise.all([total(p,"99.00"),total(q,"99.00"),total(r,"67.00")]);
  await p.locator("#paymentQrImage").waitFor({state:"visible"});
  const initialQr=await p.locator("#paymentQrImage").getAttribute("src");
  assert.match(initialQr,/^data:image\//);
  assert.match(await p.locator("#updatedAt").textContent(),/12:34/);
  assert.equal(await r.getByText("First display item",{exact:true}).count(),0);
  // Signed cashier uses the existing scoped display adapter, with inert test
  // text. This is display transport only, not a POS sale or bank payment.
  const publish=async(name,amount)=>q.evaluate(async fixture=>{
   const {updateCustomerDisplay}=await import("/src/data/operationalData.js");
   await updateCustomerDisplay(fixture.tenantId,fixture.displayId,fixture);
  },{...row(a,name,amount),updatedAt:Date.now()});
  await publish("Second display item",150);
  await Promise.all([total(p,"150.00"),total(q,"150.00")]);
  assert.notEqual(await p.locator("#paymentQrImage").getAttribute("src"),initialQr);
  assert.equal(await p.getByText("First display item",{exact:true}).count(),0);
  await total(r,"67.00");
  await first.context.setOffline(true);
  await p.locator("#pageReadyOverlay.is-error").waitFor({timeout:15000});
  assert.equal(await p.locator("#grandTotal").count(),0);
  assert.equal(await p.locator("#paymentQrImage").count(),0);
  await publish("Third display item",200);
  await total(q,"200.00");
  await first.context.setOffline(false);
  await total(p,"200.00");
  assert.equal(await p.getByText("Second display item",{exact:true}).count(),0);
  // A malformed stored row must not leak even its non-payment presentation.
  await ref.set({...row(a,"Wrong display fixture",500),displayId:"other-register"});
  await Promise.all([p.locator("#pageReadyOverlay.is-error").waitFor(),q.locator("#pageReadyOverlay.is-error").waitFor()]);
  assert.equal(await p.getByText("Wrong display fixture",{exact:true}).count(),0);
  await ref.set(row(a,"Recovered display item",250));
  await Promise.all([total(p,"250.00"),total(q,"250.00")]);
  await ref.delete();
  await Promise.all([total(p,"0.00"),total(q,"0.00")]);
  await p.locator("#paymentQrPanel").waitFor({state:"hidden"});
  assert.equal(await p.locator("#paymentQrImage").getAttribute("src"),null);
  await total(r,"67.00");
  for(const session of [first,second,isolated])assert.deepEqual(session.errors,[]);
 }finally{
  await Promise.allSettled(active.map(c=>c.close()));
  await browser?.close();await vite?.close();await db.terminate();await deleteApp(app);
 }
});
