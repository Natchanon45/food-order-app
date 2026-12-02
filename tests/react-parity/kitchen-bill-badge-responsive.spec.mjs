import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";
test("Kitchen bill badge fits the full bill number and rearranges on narrow cards",async()=>{
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
 const page=await browser.newPage();
 await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="order-delivery-workspace kitchen-page"><main><article class="card order-card" style="width:100%;max-width:520px;box-sizing:border-box"><div class="order-head"><div class="order-heading-with-queue"><span class="order-queue-badge"><small>เลขที่บิล</small><strong>B261202-00012</strong></span><div><h2>Walk-in · นั่งทานที่ร้าน</h2><small>02/12/2026 11:03 · เลขคิว: Q004</small></div></div><span class="badge">รอรับออเดอร์</span></div></article></main></body></html>');
 for(const f of ["react-app/src/ui/react-port-kitchen.css","react-app/src/ui/react-port-order-header-compact.css","public/react/parity/css/app.css","public/react/parity/css/order-delivery-workspace-theme.css"])await page.addStyleTag({content:await readFile(f,"utf8")});
 for(const [width,cardWidth] of [[280,260],[320,300],[375,355],[390,370],[440,420],[768,330],[1024,450],[1366,320],[1649,460],[1920,520],[2560,300]]){
  await page.setViewportSize({width,height:850});
  await page.locator("article").evaluate((e,w)=>e.style.width=w+"px",cardWidth);
  for(const bill of ["B261202-00012","B261202-1234567890","Q004"]){
   await page.locator(".order-queue-badge strong").evaluate((e,v)=>e.textContent=v,bill);
   const r=await page.evaluate(()=>{
    const rect=e=>{const a=e.getBoundingClientRect();return {left:a.left,right:a.right,top:a.top,bottom:a.bottom}};
    const badge=document.querySelector(".order-queue-badge"),n=badge.querySelector("strong"),range=document.createRange();
    range.selectNodeContents(n);
    const t=rect(range),b=rect(badge),h=rect(document.querySelector(".order-head")),status=rect(document.querySelector(".order-head>.badge")),title=rect(document.querySelector(".order-heading-with-queue>div"));
    return {t,b,h,status,title,lines:range.getClientRects().length,scroll:badge.scrollWidth-badge.clientWidth};
   });
   assert.ok(r.t.left>=r.b.left+3&&r.t.right<=r.b.right-3&&r.t.bottom<=r.b.bottom&&r.scroll<=1,JSON.stringify({width,cardWidth,bill,...r}));
   assert.ok(r.b.left>=r.h.left-1&&r.status.right<=r.h.right+1&&r.b.right<=r.status.left+1,JSON.stringify({width,cardWidth,bill,...r}));
   if(bill==="B261202-00012")assert.equal(r.lines,1,JSON.stringify({width,cardWidth,...r}));
   assert.ok(r.title.left>=r.h.left-1&&r.title.right<=r.h.right+1,JSON.stringify(r));
  }
  console.log("fit",width,cardWidth);
 }
 }finally{await browser.close()}
});
