import test, {before,after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {join,resolve} from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

let browser,bundle,css;
before(async()=>{
 // Standalone presentation fixture only: no app login, credentials,
 // Firebase calls, production data, or intercepted application requests.
 const temp=await mkdtemp(resolve("tests/react-parity/.provider-view-"));
 try{
  const entry=join(temp,"entry.jsx");
  const component=resolve("react-app/src/components/ProviderReceiptHistoryView.jsx");
  await writeFile(entry, `import React from "react";
import {createRoot} from "react-dom/client";
import {ProviderReceiptHistoryView} from ${JSON.stringify(component)};
const scope=document.body.dataset.scope;
let count=0;
const loadHistory=async input=>{
 if(input.scope!==scope||input.limit!==(scope==="platform"?10:50))throw Error("invalid fixture request");
 count++;document.body.dataset.calls=String(count);
 if(count===2)throw Error("fixture unavailable");
 const items=count===3?[]:[{id:"a".repeat(64),provider:"example",source:"provider",currency:"THB",amountMinor:9900,occurredAt:"2026-11-26T01:59:00.000Z",recordedAt:"2026-11-26T02:00:00.000Z",paymentVerified:false}];
 return {scope,items,hasMore:false,paymentVerified:false};
};
createRoot(document.getElementById("root")).render(<ProviderReceiptHistoryView scope={scope} loadHistory={loadHistory}/>);`);
  const built=await build({configFile:false,logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},plugins:[react()],build:{write:false,minify:false,lib:{entry,formats:["iife"],name:"ProviderViewFixture"}}});
  bundle=(Array.isArray(built)?built[0]:built).output.find(o=>o.type==="chunk").code;
 }finally{await rm(temp,{recursive:true,force:true});}
 css=(await Promise.all(["payment-companion.css","merchant-companion-observer.css","platform-collection.css","provider-receipt-history.css"].map(n=>readFile(resolve("react-app/src/ui",n),"utf8")))).join("\n");
 browser=await chromium.launch({headless:true,channel:"chrome"});
});
after(async()=>{await browser?.close();});
for(const [scope,width] of [["platform",1440],["platform",390],["platform",320],["tenant",390],["tenant",320]]){
 test("standalone "+scope+" receipt view at "+width+"px: collapsed, loaded, error, empty",async()=>{
  const page=await browser.newPage({viewport:{width,height:850}});
  page.setDefaultTimeout(5000);
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  try{
   await page.setContent('<body class="'+(scope==="platform"?"platform-pricing-page":"admin-vr-page")+'" data-scope="'+scope+'"><main id="root"></main></body>');
   await page.addStyleTag({content:"body{margin:8px;font-family:Arial,sans-serif}"+css});
   await page.addScriptTag({content:bundle});
   const show=page.getByRole("button",{name:"ดูรายการ",exact:true});
   await show.waitFor();
   assert.equal(await show.getAttribute("aria-expanded"),"false");
   assert.equal(await page.locator("body").getAttribute("data-calls"),null);
   await show.click();
   await page.getByText("99.00 บาท",{exact:true}).waitFor();
   assert.equal(await page.getByText("+99.00 บาท",{exact:true}).count(),0);
   assert.equal(await page.getByText(/ไม่ใช่ยอดเครดิตหรือยอดรับเงินที่ยืนยันแล้ว/).count(),1);
   const controlledId=await page.getByRole("button",{name:"ซ่อนรายการ",exact:true}).getAttribute("aria-controls");
   assert.ok(controlledId);
   assert.equal(await page.evaluate(id=>document.getElementById(id).hidden,controlledId),false);

   assert.equal(await page.locator("body").getAttribute("data-calls"),"1");
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(await page.locator("[data-provider-receipt-history]").evaluate(root=>{
    const title=root.querySelector(".provider-receipt-title");
    const heading=title.querySelector("strong").getBoundingClientRect();
    const subtitle=title.querySelector("small").getBoundingClientRect();
    const refresh=root.querySelector(".provider-receipt-actions button:last-child").getBoundingClientRect();
    return subtitle.top>=heading.bottom-1&&refresh.width<root.getBoundingClientRect().width/2&&refresh.right<=root.getBoundingClientRect().right+1;
   }),true,"separate title/subtitle and compact refresh");
   await page.getByRole("button",{name:"รีเฟรช",exact:true}).click();
   await page.getByText("ยังไม่สามารถอ่านประวัติธุรกรรมได้ กรุณารีเฟรช",{exact:true}).waitFor();
   const historyRows=page.locator("[data-provider-receipt-history] .platform-companion-member, [data-provider-receipt-history] .payment-companion-notice");
   assert.equal(await historyRows.count(),0);
   await page.getByRole("button",{name:"รีเฟรช",exact:true}).click();
   await page.getByText("ยังไม่มีรายการธุรกรรมจากผู้ให้บริการ",{exact:true}).waitFor();
   await page.getByRole("button",{name:"ซ่อนรายการ",exact:true}).click();
   assert.equal(await show.getAttribute("aria-expanded"),"false");
   assert.equal(await page.evaluate(id=>document.getElementById(id).hidden,controlledId),true);
  }catch(e){throw new Error(e.message+"; browser errors: "+errors.join("; "),{cause:e});}finally{await page.close();}
 });
}
