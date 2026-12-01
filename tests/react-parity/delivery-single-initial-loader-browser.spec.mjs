import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm,readFile} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

test("Delivery success keeps the single central loader until authoritative QR and artwork are ready", async()=>{
 const root=resolve("react-app");
 const dir=await mkdtemp(resolve(root,"delivery-initial-qr-loading-fixture-"));
 let vite,browser;
 try{
  await writeFile(resolve(dir,"index.html"),
   '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="./fixture.jsx"></script></body></html>');
  await writeFile(resolve(dir,"router.jsx"),`import React from "react";
   export const Link=({to,children,...props})=><a href={to} {...props}>{children}</a>;
   export const useParams=()=>({slug:"demo-kitchen"});export const useLocation=()=>({search:location.search,state:window.__handoffState||null});`);
  await writeFile(resolve(dir,"hook.js"),`import{useEffect}from"react";
   export const useParityPage=({bodyClass})=>{useEffect(()=>{document.body.className=bodyClass},[bodyClass]);return true;};`);
  await writeFile(resolve(dir,"components.jsx"),`import React,{useEffect} from"react";
   export const PublicStorefrontHeader=({title,action})=>
    <header className="app-header">
     <div className="brand"><strong>PG</strong><span>{title}</span></div>
     {action}<div className="app-locale-switcher">TH</div>
    </header>;
   export const PublicStorefrontFooter=()=> <footer>Footer</footer>;
   export const showStorefrontToast=()=>{};
   export const DeliveryPaymentCorrection=()=> <section data-firebase-original-slip-correction>
     การส่งสลิปแก้ไขต้องได้รับสิทธิ์จาก Firebase Server ก่อน
   </section>;`);
  await writeFile(resolve(dir,"store.js"),`
    const base={id:"order-customer-987654",billNo:"B261123-00045",
     paymentMethod:"promptpay",paymentStatus:"paid",status:"accepted",
     items:[{menuId:"m1",name:"ข้าวไข่เจียว",qty:1,price:70}],totalAmount:90,
     subtotalAmount:70,deliveryFee:20,recipientName:"Customer",
     recipientPhone:"0XXXXXXXXX",deliveryAddress:"Bangkok, Thailand",
     createdAt:"2026-11-23T04:10:00Z",updatedAt:"2026-11-23T04:10:00Z"};
    let listener;let current={...base,paymentStatus:"pending_verification",status:"pending",paymentQrMode:"confirmed_order_5m",paymentQrExpiresAtUTC:new Date(Date.now()+290000).toISOString()};
    window.__emit=(updates)=>{current={...base,...updates};listener?.(current);};
    window.__initialOrder=base;
    export const resolvePublicTenant=async slug=>{window.__tenantReads=(window.__tenantReads||0)+1;return {id:"tenant-demo",slug};};
    export const getPublicStoreSettings=async()=>({shopName:"PENGUIN",shopAddress:"Bangkok, Thailand"});
    export const clearPublicOrderIdIfMatches=()=>{};
    export const preparePublicOrderId=()=>"fixture-order-id";
    export const getPublicOrder=async()=>{window.__orderStarted=true;await new Promise(resolve=>window.__resolveOrder=resolve);return current;};
    export const watchPublicOrder=(_tenant,_id,cb)=>{listener=cb;return()=>{listener=null};};
    export const uploadPublicPaymentSlip=async()=>{throw Error("UNEXPECTED_UPLOAD")};
   `);
  await writeFile(resolve(dir,"client.js"),"export const functions={};");
  await writeFile(resolve(dir,"calls.js"),`
   export const httpsCallable=(_,name)=>async()=>{
    if(name!=="getPublicCompanionQrState")throw Error("UNEXPECTED_WRITE");
    window.__qrStarted=true;window.__qrReads=(window.__qrReads||0)+1;
    if(!window.__qrReleased){await new Promise(resolve=>window.__resolveQr=()=>{window.__qrReleased=true;resolve()});}
    if(window.__qrMode==="error")throw Error("NETWORK_FAILED");
    const expired=window.__qrMode==="expired";
    return {data:{mode:"confirmed_order_5m",active:!expired,canUploadSlip:expired,serverNowMs:Date.now(),expiresAtUTC:new Date(Date.now()+(expired?-1000:280000)).toISOString(),customerQRNoticeObserved:window.__qrMode==="observed",recipientId:expired?"":"0991112223",recipientName:"Synthetic test payee",reason:expired?"expired":"awaiting"}};
   };
  `);
  await writeFile(resolve(dir,"customer-actions.css"),
   await readFile("public/react/parity/css/delivery-success-customer-actions.css","utf8"));
  await writeFile(resolve(dir,"fixture.jsx"),`import React from "react";
    import "../public/parity/css/app.css";
    import "../public/parity/css/receipt-layout.css";
    import "../public/parity/css/order-delivery-workspace-theme.css";
    import "../public/parity/css/delivery-success-tracking.css";
    import "./customer-actions.css";
    import{createRoot}from"react-dom/client";
    import{DeliverySuccessPage}from"@/pages/DeliverySuccessPage";
    import{rememberDeliveryCheckout}from"@/utils/deliveryCheckoutHandoff.mjs";
    if(new URLSearchParams(location.search).has("handoff")){
     rememberDeliveryCheckout({tenant:{id:"tenant-demo",slug:"demo-kitchen"},settings:{shopName:"PENGUIN"},orderId:"order-customer-987654"});
     window.__handoffState={checkoutTenantId:"tenant-demo",checkoutQrMode:"confirmed_order_5m"};
    }
    import{I18nProvider}from"@/i18n/I18nProvider";
    createRoot(document.getElementById("root")).render(<I18nProvider><DeliverySuccessPage/></I18nProvider>);`);
  const aliases=[
   {find:"react-router-dom",replacement:resolve(dir,"router.jsx")},
   {find:"@/hooks/useParityPage",replacement:resolve(dir,"hook.js")},
   {find:"@/components/PublicStorefront",replacement:resolve(dir,"components.jsx")},
   {find:"@/firebase/client",replacement:resolve(dir,"client.js")},
   {find:"firebase/functions",replacement:resolve(dir,"calls.js")},
   {find:"@/components/DeliveryPaymentCorrection",replacement:resolve(dir,"components.jsx")},
   {find:"@/data/publicStorefrontData",replacement:resolve(dir,"store.js")},
   {find:"@",replacement:resolve(root,"src")},
  ];
  vite=await createServer({configFile:false,root,
   cacheDir:resolve(dir,".vite-cache"),plugins:[react()],
   resolve:{alias:aliases},
   server:{host:"127.0.0.1",port:0},publicDir:resolve("public")});
  await vite.listen();
  browser=await chromium.launch({channel:"chrome",headless:true});
  const url="http://127.0.0.1:"+vite.httpServer.address().port+"/"+
   basename(dir)+"/index.html?order=order-customer-987654";
  for(const width of [320,390,440,1440]){
   for(const mode of ["active","expired","error","artwork-error","resolved-during-load","observed","atomic-admission","handoff"]){
    const page=await browser.newPage({viewport:{width,height:956}});
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    let releaseArt,artRequested=false;
    const artGate=new Promise(resolve=>releaseArt=resolve);
    try{
     await page.route("**/*",async r=>{
      const u=new URL(r.request().url());
      if(u.hostname!=="127.0.0.1")return r.abort();
      if(u.pathname.endsWith("/thai-qr-payment.svg")){
       artRequested=true;await artGate;
       if(mode==="artwork-error")return r.abort();
      }
      return r.continue();
     });
     await page.goto(url+(mode==="handoff"?"&handoff=1":""),{waitUntil:"domcontentloaded"});
     const loading=page.locator("#pageReadyOverlay");
     const header=page.locator(".app-header");
     const image=page.locator("#confirmedOrderPromptPayQR");
     await page.waitForFunction(()=>window.__orderStarted===true,{},{timeout:10000}).catch(e=>{throw Error(e.message+" / "+errors.join("; "));});
     await loading.waitFor();
     if(mode==="handoff"){
      await page.waitForFunction(()=>window.__qrStarted===true);
      assert.equal(await page.evaluate(()=>window.__tenantReads||0),0);
      assert.equal(await page.evaluate(()=>window.__qrReads),1);
     }
     await page.evaluate(m=>{window.__qrMode=m==="observed"||m==="atomic-admission"?"active":m;window.__initialLoader=document.getElementById("pageReadyOverlay");window.__resolveOrder();},mode);
     await page.waitForFunction(()=>window.__qrStarted===true);
     assert.equal(await loading.isVisible(),true);
     assert.equal(await header.isVisible(),false);
     assert.equal(await page.evaluate(()=>window.__initialLoader===document.getElementById("pageReadyOverlay")),true);
     if(mode==="resolved-during-load"){
      await page.evaluate(()=>window.__emit({paymentStatus:"paid",status:"accepted"}));
      await loading.waitFor({state:"detached"});
      await page.locator("#customerReceipt").waitFor();
      assert.equal(await image.count(),0);
     }else{
      await page.evaluate(()=>window.__resolveQr());
      if(["active","artwork-error","observed","atomic-admission","handoff"].includes(mode)){
       await page.waitForFunction(()=>document.querySelector("[data-thai-payment-qr]")!==null);
       assert.equal(await loading.isVisible(),true);
       assert.equal(await header.isVisible(),false);
       assert.equal(await image.isVisible(),false);
       assert.equal(await page.evaluate(()=>window.__initialLoader===document.getElementById("pageReadyOverlay")),true);
       // The header asset is still withheld; no incomplete QR page can flash.
       for(let i=0;i<50&&!artRequested;i++)await new Promise(r=>setTimeout(r,20));
       assert.equal(artRequested,true);
       releaseArt();
       if(mode==="artwork-error"){
        await loading.waitFor({state:"detached"});
        await page.getByText("ไม่สามารถสร้างภาพ QR ได้ กรุณาลองเปิดรายการใหม่").waitFor();
        assert.equal(await image.count(),0);
       }else{
       await image.waitFor();
       await loading.waitFor({state:"detached"});
       if(mode==="handoff")assert.equal(await page.evaluate(()=>window.__qrReads),1);
       assert.equal(await page.getByRole("link",{name:"บันทึกภาพ QR"}).isVisible(),true);
       assert.match(await page.getByRole("timer").innerText(),/^0[0-4]:[0-5]\d$/);
       assert.equal(await page.evaluate(()=>{const i=document.getElementById("confirmedOrderPromptPayQR");return i.complete&&i.naturalWidth>0}),true);
       if(mode==="observed"||mode==="atomic-admission"){
        if(mode==="observed"){
         await page.evaluate(()=>{window.__qrMode="observed"});
         await page.locator("#customerQRProcessing").waitFor({timeout:8000});
         assert.equal(await image.count(),0);
         assert.equal(await page.getByRole("link",{name:"บันทึกภาพ QR"}).count(),0);
         assert.equal(await page.locator("#sweetDialogTitle").filter({hasText:"รับคำสั่งซื้อสำเร็จ"}).count(),0);
        }
        await page.evaluate(()=>window.__emit({paymentStatus:"pending_verification",status:"pending",paymentQrMode:"confirmed_order_5m",paymentQrExpiresAtUTC:new Date(Date.now()+270000).toISOString(),companionKitchenRelease:{status:"admitted_unverified"}}));
        if(mode==="atomic-admission"){
         await page.locator("#customerQRProcessing").waitFor({timeout:3000});
         assert.equal(await image.count(),0);
         assert.equal(await page.locator("#sweetDialogTitle").filter({hasText:"รับคำสั่งซื้อสำเร็จ"}).count(),0);
        }
        await page.locator("#customerQRProcessing").waitFor({state:"detached"});
        await page.getByRole("button",{name:"ติดตามคำสั่งซื้อ"}).waitFor();
        await page.getByRole("button",{name:"ติดตามคำสั่งซื้อ"}).click();
        await page.locator("#customerReceipt").waitFor();
        assert.equal(await image.count(),0);
       }
       }
      }else{
       await loading.waitFor({state:"detached"});
       assert.equal(await image.count(),0);
       if(mode==="expired")await page.locator("#customerOriginalSlipUpload").waitFor();
       else await page.getByText("ยังไม่สามารถตรวจสอบสถานะ QR จากเซิร์ฟเวอร์ได้ กรุณาลองรีเฟรชอีกครั้ง").waitFor();
      }
     }
     assert.equal(await header.isVisible(),true);
     assert.deepEqual(errors,[]);
    }finally{releaseArt();await page.close();}
   }
  }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
