import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";
test("source membership review layout reads scoped consent and never enables unready approval",async()=>{
 const root=resolve("react-app"),dir=await mkdtemp(resolve(root,"tenant-membership-fixture-"));
 let vite,browser;
 try{
  const write=(n,s)=>writeFile(resolve(dir,n),s);
  await write("index.html",'<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="./fixture.jsx"></script></html>');
  await write("fixture.jsx",`import React from "react";import "../public/parity/css/app.css";import "../src/ui/react-port-tenant-control-panel.css";import {createRoot} from "react-dom/client";import {M7PlatformMembershipReview} from "@/components/M7MembershipConsentPanels";createRoot(document.getElementById("root")).render(<main className="container tenant-admin-page"><article className="tenant-control-panel"><M7PlatformMembershipReview tenantId="fixture-shop" enabled={true}/></article></main>);`);
  await write("consent.js",`const price={monthlyPrice:590,deliveryThreshold:10000,deliveryShareRate:5};let latest={requestId:"fixture-request",status:"pending",planCode:"monthly",price};export async function readPlatformMembershipConsent(id){if(id!=="fixture-shop")throw Error("bad scope");return {writeEnabled:true,activationReady:false,latest};}export async function rejectMembershipConsent(id,requestId,note){if(id!=="fixture-shop"||requestId!==latest.requestId||note.length<20)throw Error("bad input");window.__rejected=true;latest={...latest,status:"rejected"};}`);
  vite=await createServer({configFile:false,root,cacheDir:resolve(dir,".vite-cache"),plugins:[react()],resolve:{alias:[{find:"@/data/m7MembershipConsent",replacement:resolve(dir,"consent.js")},{find:"@",replacement:resolve(root,"src")}]},server:{host:"127.0.0.1",port:0},publicDir:false});await vite.listen();
  browser=await chromium.launch({channel:"chrome",headless:true});
  for(const width of [320,390,768,1024,1440,1648]){
   const page=await browser.newPage({viewport:{width,height:900}});
   try{
    await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
    await page.goto("http://127.0.0.1:"+vite.httpServer.address().port+"/"+basename(dir)+"/index.html");
    const review=page.locator('[data-m7-superadmin-policy-review="fixture-shop"]');await review.waitFor();
    const approve=review.getByRole("button",{name:"อนุมัติและเริ่มรอบบิลใหม่"});
    assert.equal(await approve.isEnabled(),false);
    await review.locator("textarea").fill("ทดสอบคำขอด้วยข้อมูลจำลองอย่างเดียว");
    await review.getByRole("checkbox").check();
    assert.equal(await approve.isEnabled(),false);
    assert.equal(await review.locator("[data-m7-proposed-schedule]").count(),0);
    assert.equal(await review.getByText("ตรวจสอบทะเบียนย้อนหลัง").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2);
    await review.getByRole("button",{name:"ปฏิเสธ",exact:true}).click();
    await review.getByText("ปฏิเสธคำขอแล้ว",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__rejected),true);
    console.log("Source membership review PASS",width);
   }finally{await page.close();}
  }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
