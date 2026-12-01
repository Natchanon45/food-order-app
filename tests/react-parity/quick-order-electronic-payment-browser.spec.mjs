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
 await writeFile(entry,`import React,{useState} from "react";import {createRoot} from "react-dom/client";import {QuickOrderPaymentPanel} from "@/components/QuickOrderPaymentPanel";
 const base={orderId:"test-order",billNo:"B261202-00001",method:"stripe_connect",environment:"test",state:"checkout_open",payable:true,amount:315,expiresAtMs:Date.now()+60000,checkoutUrl:"https://asia-southeast1-chat-45754.cloudfunctions.net/openQuickOrderPayment?k="+"a".repeat(48)};
 function Fixture(){const [p,setP]=useState(base),[e,setE]=useState("");return <><button onClick={()=>{setP(base);setE("");}}>reset</button><button onClick={()=>setP({...base,state:"paid",terminalVerified:true,payable:false})}>paid</button><button onClick={()=>setE("unavailable")}>error</button><button onClick={()=>setP({...base,expiresAtMs:Date.now()-1})}>expired</button><button onClick={()=>setP({...base,checkoutUrl:"https://example.test/"})}>invalid</button><QuickOrderPaymentPanel payment={p} error={e} money={v=>v.toFixed(2)} customer/></>};createRoot(document.getElementById("root")).render(<Fixture/>);`);
 const output=await build({configFile:false,plugins:[react()],resolve:{alias:{"@":resolve("react-app/src")}},logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},build:{write:false,minify:false,lib:{entry,formats:["iife"],name:"POSFixture"}}});
 const bundle=(Array.isArray(output)?output[0]:output).output.find(x=>x.type==="chunk").code;
 browser=await chromium.launch({channel:"chrome",headless:true});
 const page=await browser.newPage({viewport:{width:440,height:956}});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.setContent('<html><body><div id="root"></div></body></html>');
 await page.addScriptTag({content:bundle});
 const qr=page.getByAltText("QR สำหรับเปิด Stripe Checkout (Sandbox)");
 await qr.waitFor({state:"visible"});assert.equal(await page.locator(".quick-electronic-bill strong").count(),0);assert.match(await qr.getAttribute("src"),/^data:image\/svg\+xml/);
 for(const state of ["error","expired","invalid","paid"]){
  await page.getByRole("button",{name:state,exact:true}).click();await qr.waitFor({state:"hidden"});
  await page.getByRole("button",{name:"reset",exact:true}).click();await qr.waitFor({state:"visible"});
 }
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
  assert.ok(r.qrTop>=r.cardTop&&r.qrBottom<=r.cardBottom&&r.countdownBottom<=r.cardBottom&&r.thanksBottom<=r.cardBottom+1&&r.thanksBottom<=height,JSON.stringify({width,height,...r}));
  console.log("fit",width,height,r.qrWidth,r.scroll);
 }
 // The cashier's native dialog uses the same standard modal structure.
 await page.evaluate(()=>{
  const shell=document.querySelector(".display-shell");
  const panel=shell.querySelector(".quick-electronic-payment");
  const dialog=document.createElement("dialog");
  dialog.className="quick-electronic-dialog";
  dialog.dataset.appModal="standard";
  dialog.innerHTML='<div class="quick-electronic-dialog-frame" data-app-modal-frame="true"><header class="quick-electronic-dialog-head" data-app-modal-header="true"><div class="quick-electronic-dialog-heading"><i> </i><div><h2>Payment</h2><p>Stripe Sandbox</p></div></div></header><div class="quick-electronic-dialog-body" data-app-modal-body="true"></div><footer class="quick-electronic-dialog-actions" data-app-modal-footer="true"><button class="btn">Verify</button><button class="btn">Cancel</button></footer></div>';
  panel.classList.remove("quick-electronic-payment--customer");
  const total=document.createElement("strong");total.textContent="315.00 THB";panel.querySelector(".quick-electronic-bill").append(total);
  const a=document.createElement("a");a.className="btn";a.textContent="Open Checkout";panel.append(a);
  dialog.querySelector(".quick-electronic-dialog-body").append(panel);
  shell.remove();document.body.className="";document.body.append(dialog);dialog.showModal();
 });
 for(const [width,height] of [[1649,741],[1280,720],[440,650],[375,500]]){
  await page.setViewportSize({width,height});
  const r=await page.evaluate(()=>{
   const rect=s=>document.querySelector(s).getBoundingClientRect();
   const d=rect(".quick-electronic-dialog"),h=rect(".quick-electronic-dialog-head"),f=rect(".quick-electronic-dialog-actions"),b=rect(".quick-electronic-dialog-body");
   return {top:d.top,bottom:d.bottom,left:d.left,right:d.right,headTop:h.top,bodyTop:b.top,bodyBottom:b.bottom,footerTop:f.top,footerBottom:f.bottom};
  });
  assert.ok(r.top>=0&&r.bottom<=height+1&&r.left>=0&&r.right<=width+1&&r.headTop>=r.top&&r.bodyBottom<=r.footerTop+1&&r.footerBottom<=r.bottom+1,JSON.stringify({width,height,...r}));
 }
 assert.deepEqual(errors,[]);
 }finally{await browser?.close();await rm(dir,{recursive:true,force:true});}
});
