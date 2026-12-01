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
   export async function getPlatformRevenueSharePaymentHistory(args){
    window.calls.push(args);
    const row=(id,status,amountCents)=>({paymentId:id,tenantId:args.tenantId,
      tenantName:"ร้านทดสอบ "+args.tenantId,submittedAt:"2026-11-20T10:00:00Z",
      periodStart:"2026-11-20",periodEnd:"2026-11-20",status,amountCents,provider:"manual"});
    if(args.tenantId==="bad-shop")return {source:"firebase_revenue_share_payment_records",currency:"THB",hasMore:false,items:[{...row("other","approved",999),tenantId:"foreign-shop"}]};
    if(args.status==="pending")return {source:"firebase_revenue_share_payment_records",currency:"THB",hasMore:false,items:[row("pending","pending",4500)]};
    return {source:"firebase_revenue_share_payment_records",currency:"THB",hasMore:true,items:[row("approved","approved",12500),row("unknown","unknown",null)]};
   }`);
  await writeFile(resolve(dir,"fixture.jsx"),`
   import React,{useState} from "react";
   import {createRoot} from "react-dom/client";
   import "../public/parity/css/app.css";
   import {PlatformPaymentHistory} from "@/components/PlatformPaymentHistory";
   function App(){
    const [shop,setShop]=useState("demo-shop");
    return <main><button onClick={()=>setShop("bad-shop")}>เปลี่ยนร้านทดสอบ</button>
     <PlatformPaymentHistory tenantId={shop} onOpenReview={()=>{}}/></main>;
   }
   createRoot(document.getElementById("root")).render(<App/>);`);
  vite=await createServer({configFile:false,root,plugins:[react()],
    resolve:{alias:[{find:"@/data/platformTenantService",replacement:resolve(dir,"service.js")},{find:"@",replacement:resolve(root,"src")}]},
    server:{host:"127.0.0.1",port:0},publicDir:false});
  await vite.listen();
  browser=await chromium.launch({channel:"chrome",headless:true});
  const url="http://127.0.0.1:"+vite.httpServer.address().port+"/"+basename(dir)+"/index.html";
  for(const width of [320,390,768,1440]){
   const page=await browser.newPage({viewport:{width,height:920}});
   try{
    await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
    await page.goto(url);
    await page.getByText("125.00 ฿",{exact:true}).first().waitFor();
    await page.getByText("ต้องตรวจสอบ",{exact:true}).waitFor();
    assert.equal(await page.getByText("0.00 ฿",{exact:true}).count(),0);
    await page.getByRole("button",{name:"รอตรวจสอบ",exact:true}).click();
    await page.getByText("45.00 ฿",{exact:true}).waitFor();
    assert.equal(await page.getByText("125.00 ฿",{exact:true}).count(),0);
    assert.equal((await page.evaluate(()=>window.calls)).at(-1).status,"pending");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2);
    await page.getByRole("button",{name:"เปลี่ยนร้านทดสอบ"}).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByText("ร้านทดสอบ demo-shop",{exact:true}).count(),0);
   }finally{await page.close();}
  }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
