import test,{before,after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm,readFile} from "node:fs/promises";
import {resolve,join} from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

let browser,bundle,css;
before(async()=>{
 const dir=await mkdtemp(resolve("tests/react-parity/.display-qr-fixture-"));
 try{
  const entry=join(dir,"entry.jsx");
  // Inert QR strings only: this fixture never produces a payable bank QR.
  await writeFile(entry,`import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {PosCustomerDisplayPayment} from "@/components/PosCustomerDisplayPayment";
const base={tenantId:"demo",displayId:"register",status:"editing",total:99,items:[{id:"one"}],
 paymentQr:{tenantId:"demo",displayId:"register",method:"promptpay",amount:99,payload:"DISPLAY-ONLY-TEST-A",qrImageUrl:"https://example.test/unused.png"}};
const next={...base,total:150,paymentQr:{...base.paymentQr,amount:150,payload:"DISPLAY-ONLY-TEST-B"}};
const states={first:base,next,mismatch:{...next,total:151},paid:{...next,status:"paid"},idle:{...next,status:"idle",items:[]},
 missing:{...next,paymentQr:{...next.paymentQr,payload:""}},error:{...next,paymentQr:{...next.paymentQr,error:"setup required"}},disconnect:null};
function Fixture(){
 const [row,setRow]=useState(base);
 const quick=new URLSearchParams(location.search).has("quick");
 const displayId=quick?"quick-order-fixture":"register";
 const snapshot=row&&{...row,displayId,paymentQr:{...row.paymentQr,displayId}};
 return <><nav>{Object.keys(states).map(key=><button key={key} onClick={()=>setRow(states[key])}>{key}</button>)}</nav>
 <div id="total-card-test" className="total-card"><div id="total-test">{row?.total??"-"}</div>
 <PosCustomerDisplayPayment snapshot={snapshot} tenantId="demo" displayId={displayId}
 t={(key,args)=>key.endsWith(".amount")?args.amount:key}
 formatNumber={(value,opts)=>value.toLocaleString("en-US",opts)}/></div></>;
}
createRoot(document.getElementById("root")).render(<Fixture/>);`);
  const result=await build({configFile:false,plugins:[react()],resolve:{alias:{"@":resolve("react-app/src")}},logLevel:"error",
   define:{"process.env.NODE_ENV":JSON.stringify("production")},
   build:{write:false,minify:false,lib:{entry,formats:["iife"],name:"DisplayFixture"}}});
  bundle=(Array.isArray(result)?result[0]:result).output.find(x=>x.type==="chunk").code;
 }finally{await rm(dir,{recursive:true,force:true});}
 css=await readFile("react-app/src/ui/pos-customer-display-connection.css","utf8");
 browser=await chromium.launch({channel:"chrome",headless:true});
});
after(async()=>{await browser?.close();});
for(const width of [320,390,768,1440]){
 test("display QR follows current snapshot and clears obsolete image at "+width+"px",async()=>{
  const page=await browser.newPage({viewport:{width,height:850}});
  const errors=[],remoteRequests=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{if(r.request().url().startsWith("https://"))remoteRequests.push(r.request().url());return r.abort();});
  try{
   await page.setContent('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="pos-customer-display-page"><div id="root"></div></body></html>');
   await page.addStyleTag({content:css});
   await page.addScriptTag({content:bundle});
   const qr=page.locator("#paymentQrImage"),panel=page.locator("#paymentQrPanel");
   await qr.waitFor({state:"visible"});
   const first=await qr.getAttribute("src");
   assert.match(first,/^data:image\//);
   await page.getByRole("button",{name:"next",exact:true}).click();
   await page.locator("#paymentQrAmount").getByText("150.00",{exact:true}).waitFor();
   const next=await qr.getAttribute("src");
   assert.notEqual(next,first);
   assert.equal(await page.locator("#total-test").textContent(),"150");
   for(const state of ["mismatch","paid","idle","disconnect"]){
    await page.getByRole("button",{name:state,exact:true}).click();
    await panel.waitFor({state:"hidden"});
    assert.equal(await qr.getAttribute("src"),null);
   }
   for(const state of ["missing","error"]){
    await page.getByRole("button",{name:state,exact:true}).click();
    await panel.waitFor({state:"visible"});
    assert.equal(await qr.getAttribute("src"),null);
    await page.locator("#paymentQrError").waitFor({state:"visible"});
   }
   await page.getByRole("button",{name:"first",exact:true}).click();
   await qr.waitFor({state:"visible"});
   assert.equal(await qr.getAttribute("src"),first);
   assert.deepEqual(errors,[]);
   assert.deepEqual(remoteRequests,[]);
  }finally{await page.close();}
 });
}

test("Quick Order reuses Delivery Thai QR artwork; amount changes and paid state cannot show old artwork",async()=>{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const sourceAssets={
  "/assets/images/payment-branding/thai-qr-payment.svg":"image/svg+xml",
  "/assets/images/payment-branding/promptpay.svg":"image/svg+xml",
  "/assets/images/payment-branding/thai-qr-payment-mark.png":"image/png",
  "/assets/fonts/Kanit-SemiBold.ttf":"font/ttf"
 };
 await page.route("**/*",async route=>{
  const u=new URL(route.request().url());
  if(u.origin!=="https://display-fixture.test")return route.abort();
  if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:'<html><body><div id="root"></div></body></html>'});
  const type=sourceAssets[u.pathname];
  if(type)return route.fulfill({contentType:type,body:await readFile("public"+u.pathname)});
  return route.abort();
 });
 try{
  await page.goto("https://display-fixture.test/?quick=1");
  await page.addScriptTag({content:bundle});
  const qr=page.locator("#paymentQrImage");
  await qr.waitFor({state:"visible"});
  assert.equal(await qr.getAttribute("data-thai-payment-card-image"),"true");
  const first=await qr.getAttribute("src");
  assert.match(first,/^data:image\/png/);
  // Exercise the original Thai QR artwork in the desktop display layout,
  // not a square placeholder. The fixture uses inert QR data.
  await page.evaluate(()=>{
   document.body.className="pos-customer-display-page";
   const card=document.querySelector("#total-card-test"),root=document.querySelector("#root");
   const shell=document.createElement("div");shell.className="display-shell";
   shell.innerHTML='<header class="display-header"><div class="brand"><div><strong>จอลูกค้า POS</strong><span>รายการสินค้าและยอดชำระแบบเรียลไทม์</span></div></div><div class="display-status">เชื่อมต่อแล้ว</div><div class="display-header-actions"></div></header><main class="display-main display-main--quick-order"><section class="welcome-card"><div><div class="customer-label">คุณลูกค้า</div><div class="customer-name">ลูกค้าทั่วไป</div><div class="customer-phone"></div></div><div class="promo-box">กรุณาตรวจสอบรายการสินค้าและยอดสุทธิก่อนชำระเงิน</div></section><section class="cart-card"><div class="cart-head"><h1>รายการในบิล</h1></div><div class="cart-list"></div></section><section class="total-card"><div class="total-summary">'+["รวมสินค้า","ส่วนลด","ยอดก่อน VAT","VAT","โหมด VAT","ยอดสุทธิ"].map((v,i)=>'<div class="total-row '+(i===5?'grand-row':'')+'"><span>'+v+'</span><strong>448.00</strong></div>').join("")+'</div><div class="display-thanks">ขอบคุณที่ใช้บริการ</div></section></main><footer class="display-footer"><span></span><span>อัปเดตล่าสุด 03:47:09</span></footer>';
   const total=shell.querySelector(".total-card");
   total.insertBefore(card.querySelector("#paymentQrPanel"),total.querySelector(".display-thanks"));
   root.querySelector("nav").style.display="none";
   document.body.append(shell);
   root.style.display="none";
  });
  for(const file of ["react-app/src/ui/thai-payment-qr.css","react-app/src/ui/react-port-pos-customer-display.css","public/react/parity/css/retail-customer-display.css","public/react/parity/css/retail-customer-display-responsive.css","public/react/parity/css/retail-customer-display-qr-consistency.css"]){
   await page.addStyleTag({content:await readFile(file,"utf8")});
  }
  for(const [width,height] of [[1920,1080],[1920,820],[1649,928],[1649,741],[1440,768],[1366,768],[1280,720]]){
   await page.setViewportSize({width,height});
   const r=await page.evaluate(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect();
    const c=rect(".display-main .total-card"),q=rect("#paymentQrImage"),t=rect(".display-thanks"),p=rect("#paymentQrPanel"),sum=rect(".total-summary");
    return {panelTop:p.top,panelBottom:p.bottom,summaryBottom:sum.bottom,thanksTop:t.top,cardTop:c.top,cardBottom:c.bottom,qrTop:q.top,qrBottom:q.bottom,qrWidth:q.width,qrHeight:q.height,thanksBottom:t.bottom,scroll:document.querySelector(".display-main .total-card").scrollHeight-document.querySelector(".display-main .total-card").clientHeight};
   });
   assert.ok(r.qrWidth>=220&&Math.abs(r.qrHeight/r.qrWidth-466/440)<.02&&r.qrTop>=r.cardTop&&r.qrBottom<=r.cardBottom&&r.thanksBottom<=r.cardBottom+1&&r.thanksBottom<=height&&r.cardBottom-r.thanksBottom<=16,JSON.stringify({width,height,...r}));
   assert.ok(r.scroll<=1 && r.qrTop>=r.panelTop-1 && r.qrBottom<=r.panelBottom+1 && Math.abs((r.qrTop-r.panelTop)-(r.panelBottom-r.qrBottom))<=3,JSON.stringify({width,height,...r}));
   assert.ok(r.panelTop-r.summaryBottom<=16 && r.thanksTop-r.panelBottom<=16,JSON.stringify({width,height,...r}));
   console.log("PromptPay fit",width,height,r.qrWidth,r.scroll,"centered");
  }
  await page.evaluate(()=>{
   const root=document.querySelector("#root"),card=root.querySelector("#total-card-test");
   card.append(document.querySelector("#paymentQrPanel"));document.querySelector(".display-shell").remove();
   root.style.display="";root.querySelector("nav").style.display="";
  });

  await page.getByRole("button",{name:"next",exact:true}).click();
  await page.waitForFunction(old=>{const img=document.querySelector("#paymentQrImage");return img?.getAttribute("src")&&img.getAttribute("src")!==old;},first);
  assert.equal(await page.locator("#paymentQrAmount").textContent(),"150.00 บาท");
  await page.getByRole("button",{name:"paid",exact:true}).click();
  await page.locator("#paymentQrPanel").waitFor({state:"hidden"});
  assert.equal(await qr.count(),0);
  await page.getByRole("button",{name:"first",exact:true}).click();
  await qr.waitFor({state:"visible"});
  await page.getByRole("button",{name:"mismatch",exact:true}).click();
  await page.locator("#paymentQrPanel").waitFor({state:"hidden"});
  assert.equal(await qr.count(),0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
});
