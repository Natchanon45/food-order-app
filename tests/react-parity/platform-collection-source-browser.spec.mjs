import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";
test("source collection choices and progress never infer readiness from unpaired devices or test keys",async()=>{
 const root=resolve("react-app"),dir=await mkdtemp(resolve(root,"collection-fixture-"));let vite,browser;
 try{
 const write=(n,s)=>writeFile(resolve(dir,n),s);
 await write("index.html",'<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body class="platform-pricing-page"><div id="root"></div><script type="module" src="./fixture.jsx"></script></body></html>');
 await write("fixture.jsx",`import React from "react";import "../public/parity/css/app.css";import "../public/parity/css/platform-pricing-page.css";import {createRoot} from "react-dom/client";import {PlatformCollectionPreferences} from "@/components/PlatformCollectionPreferences";createRoot(document.getElementById("root")).render(<main className="platform-pricing-shell"><PlatformCollectionPreferences/></main>);`);
 await write("firebase.js","export const functions={};");
 await write("callable.js",`export const httpsCallable=(_,name)=>async(data)=>{if(name==="getPlatformPaymentCollection")return {data:{item:{storageReady:true,configured:false,selectedMethod:"legacy",revision:0,bankCollectionReady:false,connectedDeviceCount:0}}};if(name==="getPlatformStripeWalletLiveStatus"){if(data.verify!==true)throw Error("account not checked");return {data:{mode:"live",configured:true,accountVerified:false,webhookReady:false,checkoutEnabled:false}};}throw Error("unexpected write");};`);
 await write("receiver.js",`export const loadPlatformReceiptReceiver=async()=>({receiver:{accountType:"fixture",accountNumber:"fixture",accountNameTH:"fixture"}});`);
 await write("router.jsx",`import React from "react";export const Link=({to,children,...props})=><a href={to} {...props}>{children}</a>;`);
 await write("pairing.jsx",`import {useEffect} from "react";export function PlatformCompanionPairing({onDevicesChange,onNoticesChange}){useEffect(()=>{onDevicesChange(0);onNoticesChange(0)},[]);return null;}`);
 await write("confirm.js","export const sweetConfirm=async()=>false;");
 const aliases=[["firebase/functions","callable.js"],["@/firebase/client","firebase.js"],["@/data/platformReceiptReceiver","receiver.js"],["react-router-dom","router.jsx"],[resolve(root,"src/components/PlatformCompanionPairing"),"pairing.jsx"],[resolve(root,"src/components/sweetDialog"),"confirm.js"]].map(([find,n])=>({find,replacement:resolve(dir,n)}));
 const stub=(n)=>resolve(dir,n);
 vite=await createServer({configFile:false,root,cacheDir:resolve(dir,".vite-cache"),plugins:[{name:"mock-local-components",enforce:"pre",resolveId(id){if(id==="./PlatformCompanionPairing")return stub("pairing.jsx");if(id==="./sweetDialog")return stub("confirm.js");}},react()],resolve:{alias:[...aliases,{find:"@",replacement:resolve(root,"src")}]},server:{host:"127.0.0.1",port:0},publicDir:false});await vite.listen();
 browser=await chromium.launch({channel:"chrome",headless:true});
 for(const width of [320,390,768,1024,1440,1648]){
 const page=await browser.newPage({viewport:{width,height:900}});try{
 await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
 await page.goto("http://127.0.0.1:"+vite.httpServer.address().port+"/"+basename(dir)+"/index.html");
 const stripe=page.locator('input[value="stripe"]');await stripe.waitFor();assert.equal(await stripe.isChecked(),true);
 assert.equal(await page.locator(".platform-collection-progress-step .bi-check-circle-fill").count(),0);
 await page.locator('input[value="bank_transfer"]').check();
 assert.equal(await page.locator(".platform-collection-progress-step .bi-check-circle-fill").count(),1);
 assert.equal(await page.getByRole("button",{name:"บันทึกช่องทางรับเงิน"}).isEnabled(),false);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2);
 console.log("Collection source layout PASS",width);
 }finally{await page.close();}
 }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
