import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

test("Superadmin history filters at server, retains unknown amounts and never shows another shop",async()=>{
 const root=resolve("react-app");
 const dir=await mkdtemp(resolve(root,"superadmin-history-fixture-"));
 let vite,browser;
 try{
  await writeFile(resolve(dir,"index.html"),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="./fixture.jsx"></script></body></html>');
  await writeFile(resolve(dir,"service.js"),`
   window.calls=[];
   export async function getPlatformM7PaymentHistory(args){
    window.calls.push(args);
    const row=(id,status,amountCents,invoiceKind="delivery_daily",legacyStatus="pending")=>({paymentId:id,tenantId:args.tenantId,
      tenantName:"ร้านทดสอบ "+args.tenantId,createdAt:"2026-11-20T10:00:00Z",
      invoiceKey:"2026-11-20:monthly:fixed",invoiceKind,status,legacyStatus,amountCents,verifiedCents:legacyStatus==="recorded"?null:0,convertedToCredit:false,channel:"superadmin_manual"});
    const base={source:"firebase_m7_unified_payment_history",currency:"THB",tenantId:args.tenantId,readOnly:true,settlementSourceAvailable:false,hasMore:false};
    if(args.tenantId==="bad-shop")return {...base,items:[{...row("other","checkout_ready",999),tenantId:"foreign-shop"}]};
    const rows=[row("recorded","needs_review",12500,"monthly","recorded"),row("pending","checkout_ready",4500),row("unknown","needs_review",null)];
    return {...base,items:rows.filter(r=>(args.kind==="all"||(args.kind==="platform"?r.invoiceKind==="monthly":r.invoiceKind==="delivery_daily"))&&(args.status==="all"||args.status===r.status||args.status==="pending"&&r.status==="checkout_ready"))};
   }`);
  await writeFile(resolve(dir,"fixture.jsx"),`
   import React,{useState} from "react";
   import {createRoot} from "react-dom/client";
   import "../public/parity/css/app.css";
   import {PlatformPaymentHistory} from "@/components/PlatformPaymentHistory";
   function App(){
    const [shop,setShop]=useState("demo-shop");
    return <main><button onClick={()=>setShop("bad-shop")}>เปลี่ยนร้านทดสอบ</button>
     <PlatformPaymentHistory tenantId={shop}/></main>;
   }
   createRoot(document.getElementById("root")).render(<App/>);`);
  vite=await createServer({configFile:false,root,plugins:[react()],
    resolve:{alias:[{find:"@/data/platformTenantService",replacement:resolve(dir,"service.js")},{find:"@",replacement:resolve(root,"src")}]},
    server:{host:"127.0.0.1",port:0},publicDir:false});
  await vite.listen();
  browser=await chromium.launch({channel:"chrome",headless:true});
  const url="http://127.0.0.1:"+vite.httpServer.address().port+"/"+basename(dir)+"/index.html";
  for(const width of [320,390,768,1024,1440,1920]){
   const page=await browser.newPage({viewport:{width,height:920}});
   try{
    await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
    await page.goto(url);
    await page.getByText("125.00 ฿",{exact:true}).first().waitFor();
    assert.equal(await page.locator(".m7-platform-payment-history-filters button").count(),7);
    assert.equal(await page.locator(".m7-platform-payment-history th").count(),6);
    assert.equal(await page.getByRole("button",{name:"ตรวจสอบรายการ",exact:true}).count(),0);
    assert.equal(await page.getByRole("button",{name:"รีเฟรชรายการ"}).count(),1);
    assert.equal(await page.locator("tbody tr").first().locator("td").nth(4).innerText(),"—");
    await page.locator("#m7-payment-history-fee-type").selectOption("platform");
    await page.waitForFunction(()=>document.querySelectorAll("tbody tr").length===1);
    assert.equal((await page.evaluate(()=>window.calls)).at(-1).kind,"platform");
    await page.locator("#m7-payment-history-fee-type").selectOption("all");
    await page.getByRole("button",{name:"รอชำระ",exact:true}).click();
    await page.getByText("45.00 ฿",{exact:true}).waitFor();
    assert.equal(await page.getByText("125.00 ฿",{exact:true}).count(),0);
    assert.equal((await page.evaluate(()=>window.calls)).at(-1).status,"pending");
    await page.getByRole("button",{name:"ชำระสำเร็จ",exact:true}).click();
    await page.getByText("ไม่พบประวัติการชำระตามตัวกรองที่เลือก").waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2);
    await page.getByRole("button",{name:"เปลี่ยนร้านทดสอบ"}).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByText("ร้านทดสอบ demo-shop",{exact:true}).count(),0);
   }finally{await page.close();}
  }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
