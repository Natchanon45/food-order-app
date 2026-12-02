import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm,readFile} from "node:fs/promises";
import {resolve,join} from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";
test("Stripe counter display renders the short local QR and clears it on payment, error, and expiry",async()=>{
 const dir=await mkdtemp(resolve("tests/react-parity/.pos-electronic-fixture-"));let browser;
 try{
 const entry=join(dir,"entry.jsx");
 await writeFile(entry,`import React,{useState} from "react";import {createRoot} from "react-dom/client";import {QuickOrderPaymentPanel} from "@/components/QuickOrderPaymentPanel";import {QuickOrderPaymentDialog} from "@/components/QuickOrderPaymentDialog";
 const base={orderId:"test-order",billNo:"B261202-00001",method:"stripe_connect",environment:"test",state:"checkout_open",payable:true,amount:315,expiresAtMs:Date.now()+60000,checkoutUrl:"https://asia-southeast1-chat-45754.cloudfunctions.net/openQuickOrderPayment?k="+"a".repeat(48)};
 function Fixture(){const [p,setP]=useState(base),[e,setE]=useState("");if(location.hash==="#modal")return <QuickOrderPaymentDialog payment={p} error={e} money={v=>v.toFixed(2)} onAction={action=>{document.body.dataset.action=action;}}/>;return <><button onClick={()=>{setP(base);setE("");}}>reset</button><button onClick={()=>setP({...base,state:"paid",terminalVerified:true,payable:false})}>paid</button><button onClick={()=>setP({...base,method:"promptpay",state:"paid",terminalVerified:true,payable:false})}>promptpay-paid</button><button onClick={()=>setP({...base,method:"promptpay",state:"awaiting",recipientId:"0810000000",recipientName:"Fixture",expiresAtMs:Date.now()+60000})}>promptpay</button><button onClick={()=>setP(p=>({...p,state:"observed",payable:false,noticeObserved:true}))}>observed</button><button onClick={()=>setE("unavailable")}>error</button><button onClick={()=>setP({...base,expiresAtMs:Date.now()-1})}>expired</button><button onClick={()=>setP({...base,checkoutUrl:"https://example.test/"})}>invalid</button><QuickOrderPaymentPanel payment={p} error={e} money={v=>v.toFixed(2)} customer/></>};createRoot(document.getElementById("root")).render(<Fixture/>);`);
 const output=await build({configFile:false,plugins:[react()],resolve:{alias:{"@":resolve("react-app/src")}},logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},build:{write:false,minify:false,lib:{entry,formats:["iife"],name:"POSFixture"}}});
 const bundle=(Array.isArray(output)?output[0]:output).output.find(x=>x.type==="chunk").code;
 browser=await chromium.launch({channel:"chrome",headless:true});
 const page=await browser.newPage({viewport:{width:440,height:956}});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://electronic-fixture.test/**",async r=>{
  const path=new URL(r.request().url()).pathname;
  if(path==="/")return r.fulfill({contentType:"text/html",body:'<html><body><div id="root"></div></body></html>'});
  const type={".svg":"image/svg+xml",".png":"image/png",".ttf":"font/ttf"}[path.slice(path.lastIndexOf("."))];
  if(type&&path.startsWith("/assets/"))return r.fulfill({contentType:type,body:await readFile("public"+path)});
  return r.abort();
 });
 await page.goto("https://electronic-fixture.test/");

 await page.addScriptTag({content:bundle});
 const qr=page.getByAltText("QR สำหรับเปิด Stripe Checkout (Sandbox)");
 await qr.waitFor({state:"visible"});assert.equal(await page.locator(".quick-electronic-bill > strong").count(),0);assert.match(await qr.getAttribute("src"),/^data:image\/svg\+xml/);
 for(const state of ["error","expired","invalid","paid"]){
  await page.getByRole("button",{name:state,exact:true}).click();await qr.waitFor({state:"hidden"});
  await page.getByRole("button",{name:"reset",exact:true}).click();await qr.waitFor({state:"visible"});
 }
 // PromptPay switches to the non-scannable shared progress view as soon
 // as the authoritative notice is observed, and never displays Paid early.
 await page.getByRole("button",{name:"promptpay",exact:true}).click();
 await page.locator("[data-thai-payment-card-image]").waitFor({state:"visible"});
 assert.equal(await page.locator(".quick-electronic-bill > strong").count(),0);
 assert.equal(await page.locator(".quick-electronic-bill .quick-electronic-countdown").count(),1);
 assert.equal(await page.locator("[data-thai-payment-card-image]").getAttribute("height"),"1317");
 await page.getByRole("button",{name:"observed",exact:true}).click();
 await page.locator("[data-thai-payment-progress]").waitFor({state:"visible"});
 assert.equal(await page.locator("[data-thai-payment-qr]").count(),0);
 assert.equal(await page.getByText("ชำระเงินสำเร็จ",{exact:true}).count(),0);
 await page.getByRole("button",{name:"paid",exact:true}).click();
 await page.getByText("ชำระเงินสำเร็จ",{exact:true}).waitFor({state:"visible"});
 await page.getByRole("button",{name:"reset",exact:true}).click();
 await qr.waitFor({state:"visible"});
 // Reproduce the display shell with production styles loaded in order.
 await page.evaluate(()=>{
  document.body.className="pos-customer-display-page";
  const panel=document.querySelector(".quick-electronic-payment");
  const root=document.querySelector("#root");
  const shell=document.createElement("div");shell.className="display-shell";
  shell.innerHTML='<header class="display-header"><div class="brand"><div><strong>Customer POS</strong><span>Realtime payment</span></div></div><div class="display-status">Connected</div><div class="display-header-actions"></div></header><main class="display-main display-main--electronic display-main--stripe"><section class="welcome-card"><div><div class="customer-label">Customer</div><div class="customer-name">Walk-in customer</div><div class="customer-phone"></div></div><div class="promo-box">Please check your bill before payment</div></section><section class="cart-card"><div class="cart-head"><h1>Order items</h1></div><div class="cart-list"></div></section><section class="total-card"><div class="total-summary">'+["Subtotal","Discount","Before VAT","VAT","VAT mode","Total"].map((v,i)=>'<div class="total-row '+(i===5?'grand-row':'')+'"><span>'+v+'</span><strong>680.00</strong></div>').join("")+'</div><div class="display-thanks">Thank you</div></section></main><footer class="display-footer"><span></span><span>Updated 03:07:54</span></footer>';
  shell.querySelector(".total-card").insertBefore(panel,shell.querySelector(".display-thanks"));
  root.style.display="none";
  document.body.append(shell);
 });
 for(const file of ["react-app/src/ui/react-port-pos-customer-display.css","react-app/src/ui/quick-order-electronic-payment.css","public/react/parity/css/retail-customer-display.css","public/react/parity/css/retail-customer-display-responsive.css","public/react/parity/css/retail-customer-display-qr-consistency.css"]){
  await page.addStyleTag({content:await readFile(file,"utf8")});
 }
 for(const [width,height] of [[1920,1080],[1920,820],[1649,928],[1649,741],[1440,768],[1366,768],[1280,720]]){
  await page.setViewportSize({width,height});
  const r=await page.evaluate(()=>{
   const card=document.querySelector(".total-card"),qr=document.querySelector(".quick-electronic-stripe img"),countdown=document.querySelector(".quick-electronic-countdown"),thanks=document.querySelector(".display-thanks");
   const bounds=card.getBoundingClientRect(),q=qr.getBoundingClientRect();
   return {cardBottom:bounds.bottom,cardTop:bounds.top,qrTop:q.top,qrBottom:q.bottom,qrWidth:q.width,qrHeight:q.height,countdownBottom:countdown.getBoundingClientRect().bottom,thanksBottom:thanks.getBoundingClientRect().bottom,scroll:card.scrollHeight-card.clientHeight,viewport:innerHeight};
  });
  assert.ok(r.qrWidth>=175 && Math.abs(r.qrWidth-r.qrHeight)<1,JSON.stringify({width,height,...r}));
  assert.ok(r.qrTop>=r.cardTop&&r.qrBottom<=r.cardBottom&&r.countdownBottom<=r.cardBottom&&r.thanksBottom<=r.cardBottom+1&&r.thanksBottom<=height&&r.cardBottom-r.thanksBottom<=16,JSON.stringify({width,height,...r}));
  console.log("fit",width,height,r.qrWidth,r.scroll);
 }
 // The same actual component, with compact PromptPay PNG in the locked layout.
 await page.evaluate(()=>{
  document.querySelector(".display-main").classList.remove("display-main--stripe");
  const sum=document.querySelector(".total-summary");
  [...sum.children].slice(0,-1).forEach(el=>el.remove());
  [...document.querySelectorAll("#root button")].find(el=>el.textContent==="promptpay").click();
 });
 await page.locator("[data-thai-payment-card-image]").waitFor({state:"visible"});
 await page.addStyleTag({content:await readFile("react-app/src/ui/thai-payment-qr.css","utf8")});
 for(const [width,height] of [[1920,1080],[1920,820],[1649,928],[1649,741],[1440,768],[1366,768],[1280,720]]){
  await page.setViewportSize({width,height});
  const r=await page.evaluate(()=>{
   const rect=s=>document.querySelector(s).getBoundingClientRect();
   const c=rect(".total-card"),q=rect("[data-thai-payment-card-image]"),t=rect(".display-thanks"),p=rect(".quick-electronic-artwork-slot");
   return {cardBottom:c.bottom,qrTop:q.top,qrBottom:q.bottom,qrWidth:q.width,qrHeight:q.height,thanksBottom:t.bottom,scroll:document.querySelector(".total-card").scrollHeight-document.querySelector(".total-card").clientHeight,slotTop:p.top,slotBottom:p.bottom};
  });
  assert.ok(r.qrWidth>=220&&Math.abs(r.qrHeight/r.qrWidth-439/440)<.02&&r.qrTop>=r.slotTop-1&&r.qrBottom<=r.slotBottom+1&&r.thanksBottom<=r.cardBottom+1&&r.cardBottom-r.thanksBottom<=16&&r.scroll<=1,JSON.stringify({width,height,...r}));
  console.log("compact PromptPay fit",width,height,r.qrWidth);
 }
 const source=await readFile("react-app/src/pages/PosCustomerDisplayPage.jsx","utf8");
 assert.ok(source.indexOf("{!lockedPayment&&<>")<source.indexOf('id="subtotal"')&&source.indexOf("</>}",source.indexOf('id="vatMode"'))<source.indexOf('id="grandTotal"'));
 // Customer success uses the verified terminal state for both methods.
 for(const method of ["stripe_connect","promptpay"]){
  await page.evaluate(method=>{
   const main=document.querySelector(".display-main");
   main.classList.toggle("display-main--stripe",method==="stripe_connect");
   main.classList.add("display-main--settled");
   main.querySelector(".promo-box")?.remove();
   [...document.querySelectorAll("#root button")].find(el=>el.textContent===(method==="promptpay"?"promptpay-paid":"paid")).click();
  },method);
  await page.locator(".quick-electronic-success").waitFor({state:"visible"});
  assert.equal(await page.getByText("ชำระเงินสำเร็จ",{exact:true}).count(),1);
  assert.match(await page.locator(".quick-electronic-success-details").textContent(),method==="stripe_connect"?/Stripe/:/PromptPay/);
  assert.equal(await page.locator("[data-thai-payment-qr],.quick-electronic-stripe img,.quick-electronic-countdown").count(),0);
  for(const [width,height] of [[1920,1080],[1920,820],[1649,928],[1649,741],[1440,768],[1366,768],[1280,720]]){
   await page.setViewportSize({width,height});
   const r=await page.evaluate(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect();
    const c=rect(".total-card"),p=rect(".quick-electronic-payment--settled"),s=rect(".quick-electronic-success"),t=rect(".display-thanks"),i=rect(".quick-electronic-success-icon");
    return {cardBottom:c.bottom,thanksBottom:t.bottom,panelTop:p.top,panelBottom:p.bottom,successTop:s.top,successBottom:s.bottom,iconWidth:i.width,scroll:document.querySelector(".total-card").scrollHeight-document.querySelector(".total-card").clientHeight};
   });
   assert.ok(r.iconWidth>=72&&r.successTop>=r.panelTop-1&&r.successBottom<=r.panelBottom+1&&Math.abs((r.successTop-r.panelTop)-(r.panelBottom-r.successBottom))<=3&&r.cardBottom-r.thanksBottom<=16&&r.thanksBottom<=height&&r.scroll<=1,JSON.stringify({method,width,height,...r}));
   console.log("settled fit",method,width,height);
  }
 }
 if(process.env.PENGUIN_SETTLED_SCREENSHOT){await page.setViewportSize({width:1649,height:741});await page.screenshot({path:process.env.PENGUIN_SETTLED_SCREENSHOT});}
 // Render the actual React component with the shared modal CSS and the
 // cashier route CSS, rather than a hand-written approximation.
 const modalPage=await browser.newPage({viewport:{width:1649,height:741}});
 modalPage.on("pageerror",e=>errors.push(e.message));
 await modalPage.goto("about:blank#modal");
 await modalPage.setContent('<html><body class="quick-order-page"><div id="root"></div></body></html>');
 for(const file of ["react-app/src/ui/react-port-modal-standard.css","react-app/src/ui/quick-order-electronic-payment.css","react-app/src/ui/react-port-quick-order.css","react-app/src/ui/react-port-quick-order-redesign.css","public/react/parity/css/app.css","public/react/parity/css/quick-order.css","public/react/parity/css/sweet-dialog.css"]){
  await modalPage.addStyleTag({content:await readFile(file,"utf8")});
 }
 await modalPage.addScriptTag({content:bundle});
 const modal=modalPage.locator("#quickElectronicPaymentDialog");
 await modal.waitFor({state:"visible"});
 assert.equal(await modal.locator(".app-modal__header h2").textContent(),"การชำระเงินหน้าร้าน");
 for(const [label,icon] of [["เปิด Stripe Checkout (Sandbox)","bi-box-arrow-up-right"],["ยกเลิกรายการชำระ","bi-x-circle"],["ตรวจสอบสถานะ","bi-arrow-clockwise"]]){
  const control=modal.getByRole(label.startsWith("เปิด")?"link":"button",{name:label,exact:true});
  assert.equal(await control.locator("i.app-icon."+icon).count(),1);
  assert.equal(await control.locator("span").textContent(),label);
 }

 for(const [width,height] of [[1649,741],[1280,720],[440,650],[375,500]]){
  await modalPage.setViewportSize({width,height});
  const r=await modalPage.evaluate(()=>{
   const rect=s=>document.querySelector(s).getBoundingClientRect();
   const d=rect("#quickElectronicPaymentDialog"),h=rect(".app-modal__header"),f=rect(".app-modal__footer"),b=rect(".app-modal__body"),q=rect(".quick-electronic-stripe img"),buttons=[...document.querySelectorAll(".app-modal__footer > button")].map(e=>e.getBoundingClientRect());
   return {top:d.top,bottom:d.bottom,left:d.left,right:d.right,headTop:h.top,headHeight:h.height,bodyTop:b.top,bodyBottom:b.bottom,footerTop:f.top,footerBottom:f.bottom,footerInset:buttons[0].left-d.left,rightInset:d.right-buttons.at(-1).right,qrBottom:q.bottom,checkoutBottom:rect(".quick-electronic-payment > a.btn").bottom,bodyHeight:b.height};
  });
  assert.ok(r.top>=0&&r.bottom<=height+1&&r.left>=0&&r.right<=width+1&&r.headTop>=r.top&&r.headHeight>=50&&r.bodyBottom<=r.footerTop+1&&r.footerBottom<=r.bottom+1&&r.footerInset>=10&&r.rightInset>=10,JSON.stringify({width,height,...r}));
  if(width>=1280)assert.ok(r.qrBottom<=r.bodyBottom&&r.checkoutBottom<=r.bodyBottom,JSON.stringify({width,height,...r}));
  console.log("actual modal",width,height,r);
 }
 if(process.env.PENGUIN_MODAL_SCREENSHOT){await modalPage.setViewportSize({width:1649,height:741});await modalPage.locator("#quickElectronicPaymentDialog").screenshot({path:process.env.PENGUIN_MODAL_SCREENSHOT});}
 await modalPage.getByRole("button",{name:"ตรวจสอบสถานะ"}).click();
 assert.equal(await modalPage.locator("body").getAttribute("data-action"),"verifyStripe");
 await modalPage.close();
 assert.deepEqual(errors,[]);
 }finally{await browser?.close();await rm(dir,{recursive:true,force:true});}
});
