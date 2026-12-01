import test,{before,after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {resolve,join} from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

let browser,bundle,css;
before(async()=>{
 const temp=await mkdtemp(resolve("tests/react-parity/.category-view-"));
 try{
  const component=resolve("react-app/src/components/PosCategoryMetadataFields.jsx");
  const metadata=resolve("react-app/src/data/retailCategoryMetadata.mjs");
  const locale=JSON.parse(await readFile("react-app/src/i18n/parity-translations.json","utf8")).th.pos_products;
  const entry=join(temp,"entry.jsx");
  await writeFile(entry,`import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {PosCategoryMetadataFields} from ${JSON.stringify(component)};
import {categoryMetadata} from ${JSON.stringify(metadata)};
const locale=${JSON.stringify(locale)};
const tr=key=>key.split(".").reduce((v,k)=>v?.[k],locale)||key;
function Fixture(){
 const [sort,setSort]=useState("23"),[active,setActive]=useState(false),[busy,setBusy]=useState(false),[requireActive,setRequireActive]=useState(false);
 return <><dialog id="categoryDialog" className="category-editor-dialog" ref={el=>{if(el&&!el.open)el.showModal();}}>
 <form className="payment-form category-editor-form" onSubmit={event=>{event.preventDefault();document.body.dataset.saved=JSON.stringify(categoryMetadata({sortOrder:sort,active}));}}>
 <div className="dialog-head category-editor-head"><h2>แก้ไขหมวดสินค้า</h2></div>
 <div className="category-editor-body">
 <label className="category-name-field"><span>ชื่อหมวดสินค้า</span><input defaultValue="เครื่องดื่ม"/></label>
 <PosCategoryMetadataFields sortOrder={sort} active={active} onSortOrder={setSort} onActive={setActive} busy={busy} requireActive={requireActive} tr={tr}/>
 </div><div className="dialog-actions category-editor-actions">
 <button type="button" onClick={()=>setBusy(value=>!value)}>สลับกำลังบันทึก</button>
 <button type="button" onClick={()=>{setActive(true);setRequireActive(value=>!value);}}>เลือกจากสินค้า</button>
 <button type="submit" disabled={busy}>บันทึก</button>
 </div></form></dialog></>;
}
createRoot(document.getElementById("root")).render(<Fixture/>);`);
  const result=await build({configFile:false,plugins:[react()],logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},
    build:{write:false,minify:false,lib:{entry,formats:["iife"],name:"CategoryFixture"}}});
  bundle=(Array.isArray(result)?result[0]:result).output.find(x=>x.type==="chunk").code;
 }finally{await rm(temp,{recursive:true,force:true});}
 css=(await Promise.all(["retail-pos.css","retail-products.css","retail-product-categories.css","retail-products-visual-dashboard.css"].map(file=>readFile(resolve("react-app/public/parity/css",file),"utf8")))).join("\n")+"\n"+await readFile("react-app/src/ui/pos-category-metadata.css","utf8");
 browser=await chromium.launch({channel:"chrome",headless:true});
});
after(async()=>{await browser?.close();});
for(const width of [320,390,768,1440]){
 test("actual category metadata fields fit and validate at "+width+"px",async()=>{
  const page=await browser.newPage({viewport:{width,height:width===320?480:850}});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  try{
   await page.setContent('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>');
   await page.addStyleTag({content:css});
   await page.addScriptTag({content:bundle});
   const input=page.locator("#categorySortOrder"),active=page.locator("#categoryActive");
   await input.waitFor();
   assert.equal(await input.inputValue(),"23");
   assert.equal(await active.isChecked(),false);
   await input.fill("-1");
   assert.equal(await input.evaluate(el=>el.checkValidity()),false);
   await input.fill("1000001");
   assert.equal(await input.evaluate(el=>el.checkValidity()),false);
   await input.fill("0");
   assert.equal(await input.evaluate(el=>el.checkValidity()),true);
   await page.getByRole("button",{name:"บันทึก",exact:true}).click();
   assert.deepEqual(JSON.parse(await page.locator("body").getAttribute("data-saved")),{sortOrder:0,active:false});
   await active.check();
   await input.fill("42");
   await page.getByRole("button",{name:"บันทึก",exact:true}).click();
   assert.deepEqual(JSON.parse(await page.locator("body").getAttribute("data-saved")),{sortOrder:42,active:true});
   await page.getByRole("button",{name:"สลับกำลังบันทึก",exact:true}).click();
   assert.equal(await input.isDisabled(),true);
   assert.equal(await active.isDisabled(),true);
   await page.getByRole("button",{name:"สลับกำลังบันทึก",exact:true}).click();
   await page.getByRole("button",{name:"เลือกจากสินค้า",exact:true}).click();
   assert.equal(await active.isDisabled(),true);
   assert.equal(await active.isChecked(),true);
   assert.equal(await input.isDisabled(),false);
   assert.ok(await page.locator("#categoryDialog").evaluate(el=>{const box=el.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth+1&&box.top>=0&&box.bottom<=innerHeight+1;}));
   const fit=await page.locator(".category-editor-form").evaluate(el=>{
    const r=el.getBoundingClientRect();
    return {width:el.clientWidth,scroll:el.scrollWidth,offenders:[...el.querySelectorAll("*")].map(x=>({cl:x.className,tag:x.tagName,right:Math.round(x.getBoundingClientRect().right-r.right),left:Math.round(r.left-x.getBoundingClientRect().left),width:x.scrollWidth,client:x.clientWidth})).filter(x=>x.right>2||x.left>2||x.width>x.client+3).slice(0,15)};
   });
   assert.ok(fit.scroll<=fit.width+2,JSON.stringify(fit));
   assert.deepEqual(errors,[]);
  }finally{await page.close();}
 });
}
