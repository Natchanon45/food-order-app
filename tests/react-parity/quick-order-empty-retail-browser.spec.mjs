import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";
test("Restaurant empty cart matches Retail POS surface without invented decoration",async()=>{
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
 const page=await browser.newPage();
 await page.setContent('<body class="quick-order-page"><div class="quick-cart-list" style="height:300px;width:100%;max-width:400px"><div class="quick-cart-empty">ยังไม่มีรายการ</div></div></body>');
 for(const f of ["public/react/parity/css/quick-order.css","react-app/src/ui/react-port-quick-order.css","react-app/src/ui/react-port-quick-order-redesign.css"])await page.addStyleTag({content:await readFile(f,"utf8")});
 for(const [width,height] of [[1649,741],[1280,720],[440,956]]){
  await page.setViewportSize({width,height});
  const r=await page.evaluate(()=>{const e=document.querySelector(".quick-cart-empty"),s=getComputedStyle(e),p=getComputedStyle(e,"::before"),a=e.getBoundingClientRect(),b=e.parentElement.getBoundingClientRect();return {background:s.backgroundColor,color:s.color,border:s.borderTopColor,radius:s.borderRadius,weight:s.fontWeight,before:p.content,align:s.placeItems,width:a.width,outer:b.width,scroll:e.parentElement.scrollHeight-e.parentElement.clientHeight}});
  assert.equal(r.background,"rgb(248, 251, 249)");assert.equal(r.border,"rgb(207, 228, 214)");assert.equal(r.radius,"14px");assert.equal(r.weight,"400");assert.equal(r.before,"none");assert.equal(r.align,"center");assert.ok(r.width>r.outer-35&&r.scroll<=1,JSON.stringify(r));
 }
 }finally{await browser.close()}
});
