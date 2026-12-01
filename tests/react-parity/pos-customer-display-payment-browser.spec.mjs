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
 return <><nav>{Object.keys(states).map(key=><button key={key} onClick={()=>setRow(states[key])}>{key}</button>)}</nav>
 <div id="total-card-test" className="total-card"><div id="total-test">{row?.total??"-"}</div>
 <PosCustomerDisplayPayment snapshot={row} tenantId="demo" displayId="register"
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
