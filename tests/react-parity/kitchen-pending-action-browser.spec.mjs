import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

test("Kitchen shows immediate per-order pending feedback, suppresses double-clicks and releases after confirmation or error",async()=>{
 const root=resolve("react-app"),dir=await mkdtemp(resolve(root,"kitchen-pending-fixture-"));
 let server,browser;
 try{
  await writeFile(resolve(dir,"index.html"),'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="kitchen-page"><div id="root"></div><script type="module" src="./fixture.jsx"></script></body></html>');
  await writeFile(resolve(dir,"fixture.jsx"),`import React,{useState} from "react";
   import{createRoot}from"react-dom/client";
   import{KitchenStatusButton,useKitchenPendingActions}from"@/components/KitchenPendingAction";
   import "@/ui/react-port-kitchen.css";
   import "@/ui/kitchen-source-safe-actions.css";
   import "../public/parity/css/app.css";
   function App(){
    const pending=useKitchenPendingActions();
    const [orders,setOrders]=useState([{id:"bill-a",status:"pending"},{id:"bill-b",status:"pending"}]);
    const [error,setError]=useState("");
    const run=async(order,status)=>{
     if(!pending.begin(order.id,{kind:"status"}))return;
     window.calls=(window.calls||0)+1;
     try{await new Promise((resolve,reject)=>{window.finish=()=>window.rejectNext?reject(Error("test failure")):resolve();});
      setOrders(current=>current.map(row=>row.id===order.id?{...row,status}:row));
     }catch(e){setError(e.message);}finally{pending.end(order.id);}
    };
    return <main><div id="error" role="status">{error}</div>{orders.map(order=><article className="order-card" key={order.id}>
     <div data-current={order.id}>{order.status}</div>
     <div className="kitchen-safe-order-actions">
       <KitchenStatusButton order={order} status={order.status==="pending"?"accepted":"cooking"} label={order.status==="pending"?"รับออเดอร์":"เริ่มทำ"} cls="btn-primary" icon="check" pending={Boolean(pending.pending[order.id])} loadingLabel="กำลังโหลด..." onStatus={run}/>
       <button data-other={order.id} disabled={Boolean(pending.pending[order.id])}>แก้ไข</button>
     </div>
    </article>)}</main>;
   }
   createRoot(document.getElementById("root")).render(<App/>);`);
  server=await createServer({configFile:false,root,plugins:[react()],resolve:{alias:{"@":resolve(root,"src")}},server:{host:"127.0.0.1",port:0}});
  await server.listen();browser=await chromium.launch({channel:"chrome",headless:true});
  for(const width of [320,440,1280]){
   const page=await browser.newPage({viewport:{width,height:850}});
   try{
    await page.goto("http://127.0.0.1:"+server.httpServer.address().port+"/"+basename(dir)+"/index.html");
    const a=page.locator('button[data-id="bill-a"]'),b=page.locator('button[data-id="bill-b"]');
    await a.waitFor();
    await a.evaluate(el=>{el.click();el.click();});
    await page.locator('button[data-id="bill-a"][aria-busy="true"] svg.kitchen-action-spinner').waitFor({timeout:3000});
    assert.equal(await a.isDisabled(),true);
    assert.equal(await b.isEnabled(),true);
    assert.equal(await page.locator('[data-other="bill-a"]').isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.calls),1);
    assert.equal(await page.locator('[data-current="bill-a"]').innerText(),"pending");
    await page.evaluate(()=>window.finish());
    await page.waitForFunction(()=>document.querySelector('[data-current="bill-a"]').textContent==="accepted");
    assert.equal(await a.isEnabled(),true);
    assert.equal(await a.innerText(),"เริ่มทำ");
    await page.evaluate(()=>{window.rejectNext=true;});
    await a.click();
    await page.locator('button[data-id="bill-a"][aria-busy="true"]').waitFor();
    await page.evaluate(()=>window.finish());
    await page.getByText("test failure",{exact:true}).waitFor();
    assert.equal(await a.isEnabled(),true);
    assert.equal(await page.locator('[data-current="bill-a"]').innerText(),"accepted");
   }finally{await page.close();}
  }
 }finally{await browser?.close();await server?.close();await rm(dir,{recursive:true,force:true});}
});
