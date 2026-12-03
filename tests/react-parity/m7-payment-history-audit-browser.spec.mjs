import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";
test("audit panel reads on demand, distinguishes evidence, rejects unsafe response and fits mobile",async()=>{
 const root=resolve("react-app"),dir=await mkdtemp(resolve(root,"m7-audit-fixture-"));
 let vite,browser;
 try{
  await writeFile(resolve(dir,"index.html"),'<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="./fixture.jsx"></script></html>');
  await writeFile(resolve(dir,"fixture.jsx"),'import React from "react";import {createRoot} from "react-dom/client";import {M7PaymentHistoryAudit} from "@/components/M7PaymentHistoryAudit";createRoot(document.getElementById("root")).render(<M7PaymentHistoryAudit tenantId="fixture-shop"/>);');
  await writeFile(resolve(dir,"firebase.js"),"export const functions={};");
  await writeFile(resolve(dir,"callable.js"),`export const httpsCallable=(_,name)=>async(input)=>{
   if(name!=="getPlatformM7PaymentHistoryAudit"||input.tenantId!=="fixture-shop")throw Error("bad request");
   window.__auditReads=(window.__auditReads||0)+1;
   const c={records:1,recorded:1,withFileClaim:1,missingFileClaim:0,missingBankClaim:0,conflictingClaim:0,withoutBankReference:0,invalidEvidence:0,stripeWallet:0};
   return {data:{ok:true,tenantId:input.tenantId,mode:"historical_claim_audit_read_only",channels:{revenue_share:c,wallet_topup:c,hybrid:c,merchant_delivery:c},historyTruncated:true,ownedClaims:2,malformedClaims:0,orphanClaims:0,duplicateAliasRows:0,pgConnect:{merchantCashierReconciliations:1,merchantNotices:2,platformBankEvidenceAvailable:false},stripeTestReservations:1,bankSettlementVerified:false,sourceCertified:!!window.__unsafe,canIssueRealInvoice:false,canApplyServiceCredit:false,canReleaseTenant:false,writesPerformed:false}};
  };`);
  vite=await createServer({configFile:false,root,cacheDir:resolve(dir,".vite-cache"),plugins:[react()],resolve:{alias:[{find:"@/firebase/client",replacement:resolve(dir,"firebase.js")},{find:"firebase/functions",replacement:resolve(dir,"callable.js")},{find:"@",replacement:resolve(root,"src")}]},server:{host:"127.0.0.1",port:0},publicDir:false});
  await vite.listen();browser=await chromium.launch({channel:"chrome",headless:true});
  for(const width of [320,390,1440]){
   const page=await browser.newPage({viewport:{width,height:900}});
   try{
    await page.goto("http://127.0.0.1:"+vite.httpServer.address().port+"/"+basename(dir)+"/index.html");
    const button=page.getByRole("button",{name:"ตรวจสอบทะเบียนย้อนหลัง"});
    await button.waitFor();assert.equal(await page.evaluate(()=>window.__auditReads||0),0);
    await button.click();await page.getByText(/ข้อมูลเกินขอบเขตการตรวจ/).waitFor();
    assert.equal(await page.locator("article").count(),4);
    await page.getByText(/ยังไม่ใช่หลักฐานเงินเข้า Platform/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2);
    await page.evaluate(()=>{window.__unsafe=true});
    await button.click();await page.getByRole("alert").waitFor();
    assert.equal(await page.locator("article").count(),0);
   }finally{await page.close();}
  }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
