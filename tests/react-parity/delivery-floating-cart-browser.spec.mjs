import {test,expect} from "@playwright/test";
import fs from "node:fs";
const read=p=>fs.readFileSync(p,"utf8");
const css=[
 read("react-app/src/ui/react-port-viewport-footer.css"),
 read("react-app/src/ui/react-port-delivery.css"),
 ...["app.css","pos-refresh.css","mobile-menu-scroll.css","order-delivery-workspace-theme.css","shared-responsive.css"].map(f=>read("react-app/public/parity/css/"+f))
].join("\n");
for(const width of [320,440,899,900,1280,1920]){
 test("delivery total floats above version footer at "+width,async({page})=>{
  await page.setViewportSize({width,height:850});
  await page.setContent('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body class="order-delivery-workspace delivery-page customer-order-page"><main class="container" style="min-height:1400px">Menu</main><div class="cart-bar"><div><small>ยอดรวมพร้อมค่าส่ง</small><div>59.00 บาท</div></div><button class="btn btn-primary">สรุปคำสั่งซื้อ</button></div><footer class="app-version" data-shared-app-footer>PENGUIN • Version 0.4.305</footer></body></html>');
  const measure=()=>page.evaluate(()=>{
   const bar=document.querySelector(".cart-bar"),footer=document.querySelector("footer");
   return {gap:footer.getBoundingClientRect().top-bar.getBoundingClientRect().bottom,position:getComputedStyle(bar).position,top:bar.getBoundingClientRect().top};
  });
  const first=await measure();
  expect(first.position).toBe("fixed");
  expect(first.gap).toBeGreaterThanOrEqual(width>=900?11:6);
  await page.evaluate(()=>scrollTo(0,500));
  const next=await measure();
  expect(next.top).toBeCloseTo(first.top,0);
 });
}
