import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {chromium} from "playwright";
const markup='<header class="app-header super-admin-header">ระบบกลาง</header><main class="container platform-shell"><section class="hero platform-hero"><h1>ศูนย์ควบคุมผู้ดูแลระบบ</h1><p>จัดการร้านค้าและสถานะระบบจากส่วนกลาง โดยแยกออกจากระบบปฏิบัติการของแต่ละร้าน</p></section><section class="nav-cards platform-cards">'+Array.from({length:4},()=>'<a class="card nav-card"><i class="bi bi-people app-icon"></i><strong>จัดการร้านค้า</strong><small>สร้างร้าน กำหนด Owner เปิดหรือระงับบัญชี</small></a>').join('')+'</section><section class="card platform-google-api-card platform-card-collapsible bankalert-stripe-settings" data-expanded="false"><div class="section-title platform-google-api-title platform-card-accordion-head"><h2 class="platform-card-accordion-heading"><button class="platform-card-accordion-trigger"><span class="platform-card-accordion-copy"><span class="platform-card-accordion-title"><i class="bi bi-qr-code"></i><span>Stripe · การรับชำระเงินของระบบกลาง</span></span><span class="platform-card-accordion-description">รับค่าบริการ Platform ส่วนแบ่งรายวัน และเติมเครดิต Lalamove</span></span><span class="platform-card-accordion-trailing"><span class="badge">พร้อมใช้งาน</span><span class="platform-card-accordion-action"><i class="bi bi-chevron-down"></i></span></span></button></h2></div><div hidden class="platform-card-accordion-panel"></div></section></main>';
test("Platform dashboard source cascade and card ordering",async()=>{
 const jsx=readFileSync("react-app/src/pages/PlatformPage.jsx","utf8");
 const order=['<div id="platformStripeSettings">','titleId="platformBrandingTitle"','titleId="platformGoogleApiTitle"','anchorId="platformReceiverSettings"','titleId="platformLalamoveTitle"','titleId="platformScopeTitle"'];
 for(let i=0;i<order.length;i++){assert.ok(jsx.includes(order[i]),order[i]);if(i)assert.ok(jsx.indexOf(order[i-1])<jsx.indexOf(order[i]),order[i]);}
 assert.doesNotMatch(jsx,/platformAndroidDownloadsTitle|AndroidAppDownloads/);
 assert.match(jsx,/bodyClass: "platform-control-center-page"/);
 const entry=readFileSync("public/react/index.html","utf8");
 const asset=entry.match(/href="(\/react\/assets\/index-[^"]+\.css)"/)[1];
 const files=["/react/parity/css/app.css","/react/parity/css/shared-responsive.css","/react/parity/css/platform-control-center.css","/react/parity/css/super-admin-header.css",asset];
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
  for(const width of [320,390,768,1024,1440,1920]){
   const page=await browser.newPage({viewport:{width,height:900}});
   try{
    await page.setContent('<body class="platform-control-center-page" data-roles="super_admin"><div id="root">'+markup+'</div></body>');
    for(const f of files)await page.addStyleTag({content:readFileSync("public"+f,"utf8").replace(/@import\s+(?:"[^"]*"|'[^']*'|url\([^)]*\))[^;]*;/g,"")});
    const r=await page.evaluate(()=>{
     const css=q=>getComputedStyle(document.querySelector(q));
     const rect=q=>document.querySelector(q).getBoundingClientRect();
     return {heroPadding:css(".platform-hero").padding,heroMargin:css(".platform-hero").marginBottom,
      heroWidth:rect(".platform-hero").width,heroHeight:rect(".platform-hero").height,cardPadding:css(".platform-google-api-card").padding,
      cardHeight:rect(".platform-google-api-card").height,navGap:css(".platform-cards").gap,
      title:css(".platform-hero h1").fontSize,background:css("body").backgroundImage,
      overflow:document.documentElement.scrollWidth>innerWidth+1};
    });
    assert.equal(r.heroPadding,width<=900?"16px":"22px");
    assert.equal(r.heroMargin,"18px");assert.equal(r.cardPadding,"16px");
    assert.equal(r.navGap,"12px");assert.match(r.background,/radial-gradient/);assert.equal(r.overflow,false);
    if(width>=1220){assert.equal(r.heroWidth,1192);assert.ok(Math.abs(r.heroHeight-120.6875)<1);assert.ok(Math.abs(r.cardHeight-105.625)<1);}
    console.log("Platform source layout PASS",width);
   }finally{await page.close();}
  }
 }finally{await browser.close();}
});
