import {test,expect} from "@playwright/test";
import fs from "node:fs";
const read=p=>fs.readFileSync(p,"utf8");
const component=read("react-app/src/components/CompanionConfirmedQr.jsx");
const button=component.match(/<button id="customerRetrySlipRemove"[\s\S]*?<\/button>/)[0]
 .replaceAll("className=","class=")
 .replace(" onClick={clearFile}","")
 .replaceAll("strokeWidth=","stroke-width=")
 .replaceAll("strokeLinecap=","stroke-linecap=");
const css=[
 read("react-app/src/ui/react-port-delivery-success.css"),
 read("react-app/src/ui/companion-qr.css"),
 ...["app.css","receipt-layout.css","payment-slip.css","icons.css","order-delivery-workspace-theme.css","delivery-success-tracking.css","delivery-success-customer-actions.css","shared-responsive.css"].map(f=>fs.existsSync("react-app/public/parity/css/"+f)?read("react-app/public/parity/css/"+f):fs.existsSync("public/parity/css/"+f)?read("public/parity/css/"+f):"")
].join("\n");
for(const width of [320,375,440,768,1024,1280,1920]){
 test("slip remove icon is centered on both axes at "+width,async({page})=>{
  await page.setViewportSize({width,height:850});
  await page.setContent('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body class="order-delivery-workspace od-receipt-page delivery-success-page"><main style="max-width:760px;margin:auto"><div id="customerRetrySlipPanel"><div class="payment-slip-wrap customer-retry-slip-wrap"><label class="customer-retry-slip-label">แนบสลิปต้นฉบับ</label><div class="payment-slip-dropzone has-file" style="height:220px"></div>'+button+'</div></div></main></body></html>');
  const measure=()=>page.locator("#customerRetrySlipRemove").evaluate(b=>{
   const a=b.getBoundingClientRect(),g=b.querySelector("svg").getBoundingClientRect();
   return {dx:g.x+g.width/2-a.x-a.width/2,dy:g.y+g.height/2-a.y-a.height/2,width:a.width,height:a.height};
  });
  for(const state of ["normal","hover","focus"]){
   if(state==="hover")await page.locator("#customerRetrySlipRemove").hover();
   if(state==="focus")await page.locator("#customerRetrySlipRemove").focus();
   const m=await measure();
   expect(Math.abs(m.dx)).toBeLessThanOrEqual(.5);
   expect(Math.abs(m.dy)).toBeLessThanOrEqual(.5);
   expect(m.width).toBeCloseTo(m.height,0);
  }
 });
}
