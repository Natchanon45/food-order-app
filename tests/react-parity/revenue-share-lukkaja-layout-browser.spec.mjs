import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {resolve,basename} from "node:path";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
import {chromium} from "playwright";

test("LUKKAJA report layout renders actual PENGUIN JSX with responsive filters and read-only invoice ledger", async()=>{
 const root=resolve("react-app");
 const dir=await mkdtemp(resolve(root,"revenue-share-layout-fixture-"));
 let vite,browser;
 try{
  const write=(file,content)=>writeFile(resolve(dir,file),content);
  await write("index.html",'<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body class="order-delivery-workspace revenue-share-report-page"><div id="root"></div><script type="module" src="./fixture.jsx"></script></body></html>');
  await write("auth.js","const state={status:'ready',profile:{uid:'fixture-user',role:'owner'}};export const useAuth=()=>state;");
  await write("tenant.js","const state={status:'ready',tenant:{id:'fixture-tenant',createdAt:'2026-06-21',billingCycleAnchorAt:'2026-06-21'}};export const useTenant=()=>state;");
  await write("i18n.js",`const t=key=>({"revenue_share_report.period.daily":"รายวัน","revenue_share_report.period.monthly":"รายเดือน","revenue_share_report.period.yearly":"รายปี","revenue_share_report.period.custom":"กำหนดเอง","revenue_share_report.period.start":"วันที่เริ่มต้น","revenue_share_report.period.end":"วันที่สิ้นสุด","revenue_share_report.period.date":"วันที่","revenue_share_report.period.month":"เดือน","revenue_share_report.period.year":"ปี","revenue_share_report.period.title":"ช่วงเวลารายงาน","revenue_share_report.period.description":"เลือกรายวัน รายเดือน รายปี หรือกำหนดช่วงเอง","revenue_share_report.hero.title":"ยอดขายและส่วนแบ่ง","revenue_share_report.header.title":"ยอดขายและส่วนแบ่ง","revenue_share_report.header.back":"กลับ"})[key]||key.split(".").pop();const state={t,intlLocale:"th-TH",formatNumber:(n,o)=>new Intl.NumberFormat("th-TH",o).format(n)};export const useI18n=()=>state;`);
  await write("router.jsx","import React from 'react';export const Link=({to,children,...props})=><a href={to} {...props}>{children}</a>;export const Navigate=()=>null;");
  await write("hook.js","export const useParityPage=()=>true;");
  await write("components.jsx","export const PageReadyOverlay=()=>null;export const ParityFooter=()=>null;export const LocaleSwitcher=()=>null;export const UserMenu=()=>null;export const MerchantServiceTerms=()=>null;export const M7StripeTestReservation=()=>null;export const M7FinanceEvidenceHistory=()=>null;");
  await write("report.js",`export const getRevenueShareAccess=async()=>({enabled:true,billingCycle:"daily",deliveryThreshold:10000,deliveryShareRate:5,premiumMonthlyPrice:590});export const getRevenueShareReport=async(args)=>{window.__reportArgs=args;return {period:{startDate:"2026-11-21",endDate:"2026-12-20"},summary:{inStoreSales:2348,storefrontOrderSales:2348,posSales:0,deliveryOrderSales:6692,monthlyDeliverySales:6692,deliveryShareBase:window.__reportAmount?1500:0,deliveryShareAmount:window.__reportAmount||0,customerDeliveryFees:100,lalamoveDeliveryCost:50},wallet:{storageReady:true},lalamoveFailures:[]}};export const listRevenueSharePayments=async()=>[];export const getRevenueShareSlipUrl=async()=>{throw Error("Not allowed in fixture")};export const submitRevenueSharePayment=async()=>{throw Error("Not allowed in fixture")};`);
  await write("ledger.js",`export const listOwnIssuedHybridInvoices=async({expectedTenantId})=>{if(expectedTenantId!=="fixture-tenant")throw Error("wrong tenant");window.__invoiceReads=(window.__invoiceReads||0)+1;return {items:window.__emptyInvoice?[]:[{id:"fixture-invoice",date:"2026-12-01",kind:"fixed_monthly",amount:590,displayStatus:"paid"},{id:"fixture-open-invoice",date:"2026-12-02",kind:"delivery_daily",amount:75,displayStatus:"issued"}],hasMore:false,cursor:null}};`);
  await write("firebase.js","export const functions={};");
  await write("callable.js",`const price={currency:"THB",monthlyPrice:590,annualPrice:5900,deliveryThreshold:10000,deliveryShareRate:5,monthlySlipQuota:100};
 const offers=["monthly","yearly"].map((planCode,i)=>({tenantId:"fixture-tenant",planCode,price,offerDigest:String(i+1).repeat(64),termsOnly:true,noRetroactiveBilling:true}));
 export const httpsCallable=(_,name)=>async(input)=>{
 if(name==="getPublicSubscriptionPricing")return {data:{ok:true,config:{monthlySlipQuota:100}}};
 if(name==="submitOwnM7MembershipConsent"){if(input.accepted!==true||input.offerDigest!==offers.find(x=>x.planCode===input.planCode)?.offerDigest)throw Error("bad consent");window.__consentLatest={requestId:"fixture-request",status:"pending",...offers.find(x=>x.planCode===input.planCode)};}
 else if(name!=="getOwnM7MembershipConsent")throw Error("Unexpected callable");
 return {data:{ok:true,tenantId:"fixture-tenant",mode:"consent_only",sourceCertified:false,activationReady:false,membershipTransitionApplied:false,canIssueRealInvoice:false,canSettleMoney:false,writeEnabled:true,offers,latest:window.__consentLatest||null,proposedSchedule:window.__consentLatest?{proposedEffectiveOn:"2026-12-03",trialStart:"2026-12-03",trialEnd:"2027-01-02",firstPaidDay:"2027-01-03",firstPaidTermEnd:"2028-01-02",firstDeliveryCycleEnd:"2027-01-02",hypothetical:true,issued:false,canChangeAccess:false}:null}};
 };`);
  await write("history.js",`export const readMerchantPaymentHistory=async(tenantId,{status,kind})=>{if(tenantId!=="fixture-tenant")throw Error("wrong tenant");window.__historyReads=(window.__historyReads||0)+1;if(window.__historyFailure)throw Error("unavailable");return {items:status==="pending"||kind==="platform"?[]:[{paymentId:"fixture-payment",invoiceKind:"delivery_daily",sourceKind:"legacy_delivery_revenue_share",status:"recorded",amountCents:59000,recordedCents:59000,createdAt:"2026-12-01T05:00:00Z",invoiceKey:"2026-12-01"}],hasMore:false}};`);
  await write("fixture.jsx",`import React from "react";import "../../public/assets/vendor/bootstrap-icons/bootstrap-icons.min.css";import "../public/parity/css/app.css";import "../public/parity/css/revenue-share-report.css";import "../src/ui/react-port-revenue-share-cascade-isolation.css";import {createRoot} from "react-dom/client";import {RevenueShareReportPage} from "@/pages/RevenueShareReportPage";import {RevenueShareMembershipCard} from "@/components/RevenueShareMembershipCard";const root=createRoot(document.getElementById("root"));root.render(<RevenueShareReportPage/>);window.__renderMembershipFixture=policyState=>root.render(<main className="revenue-share-dashboard"><RevenueShareMembershipCard tenant={{id:"fixture-tenant"}} isOwner={false} policyState={policyState}/></main>);`);
  const aliases=[
    ["@/auth/AuthProvider","auth.js"],["@/tenant/TenantProvider","tenant.js"],["@/i18n/I18nProvider","i18n.js"],["@/hooks/useParityPage","hook.js"],["@/data/revenueShareReportData","report.js"],["@/data/hybridIssuedInvoiceStatusClient","ledger.js"],["@/data/revenueShareServicePaymentHistory","history.js"],["@/firebase/client","firebase.js"],["firebase/functions","callable.js"],["react-router-dom","router.jsx"],
    ...["PageReadyOverlay","ParityFooter","LocaleSwitcher","UserMenu","MerchantServiceTerms","M7StripeTestReservation"].map(name=>["@/components/"+name,"components.jsx"])
  ].map(([find,file])=>({find,replacement:resolve(dir,file)}));
  aliases.push({find:"@",replacement:resolve(root,"src")});
  vite=await createServer({configFile:false,root,cacheDir:resolve(dir,".vite-cache"),plugins:[react()],resolve:{alias:aliases},server:{host:"127.0.0.1",port:0},publicDir:false});
  await vite.listen();
  browser=await chromium.launch({channel:"chrome",headless:true});
  for(const width of [320,390,768,1024,1440,1648]){
   const page=await browser.newPage({viewport:{width,height:900}});
   try{
    await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
    await page.goto("http://127.0.0.1:"+vite.httpServer.address().port+"/"+basename(dir)+"/index.html");
    await page.locator("#reportSalesDetails").waitFor();
    assert.match(await page.locator("#orderSales").innerText(),/6,692\.00/);
    assert.equal(await page.locator("#m7MerchantEvidenceHistory").count(),0);
    assert.equal(await page.locator("[data-report-test-tools]").count(),0);
    assert.equal(await page.locator("#merchantLegacyPaymentWorkspace").count(),0);
    const order=await page.evaluate(()=>{
      const main=document.querySelector(".revenue-share-dashboard");
      return [...main.children].filter(el=>el.getBoundingClientRect().height>0).sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top).map(el=>el.id||el.className);
    });
    assert.equal(order[0],"hero revenue-share-hero");
    assert.equal(order[1],"report-workspace-nav");
    assert.ok(order.indexOf("card report-filter-card")<order.indexOf("reportSalesDetails"));
    assert.ok(order.indexOf("reportSalesDetails")<order.indexOf("merchantBillingWorkspace"));
    assert.ok(order.indexOf("merchantBillingWorkspace")<order.indexOf("reportPaymentHistoryDisclosure"));
    assert.ok(order.indexOf("reportPaymentHistoryDisclosure")<order.indexOf("reportOtherTotals"));
    assert.ok(order.indexOf("reportOtherTotals")<order.indexOf("report-extra"));
    assert.ok(order.indexOf("report-extra")<order.indexOf("report-membership-settings"));
    assert.equal(await page.locator("#reportPaymentHistoryDisclosure").evaluate(el=>el.open),false);
    assert.equal(await page.evaluate(()=>window.__historyReads||0),0);
    for(const mode of ["daily","monthly","yearly","custom"]){
     await page.locator('[data-report-period="'+mode+'"]').click();
     const control=page.locator('[data-period-control="'+mode+'"]');
     await control.waitFor({state:"visible"});
     assert.equal(await page.locator('[data-period-control]:visible').count(),1);
     assert.equal(await page.locator("#merchantBillingWorkspace").count(),1);
     assert.equal(await page.locator("#reportPaymentHistoryDisclosure").count(),1);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2,"overflow at "+width+" "+mode);
    }
    await page.locator("#reportSalesDetails").waitFor();
    const geometry=await page.locator("#reportStartDate").evaluate(el=>{const label=el.parentElement.getBoundingClientRect(),caption=el.previousElementSibling.getBoundingClientRect();return {inside:caption.top>=label.top&&caption.bottom<=label.bottom,border:getComputedStyle(el.parentElement).borderTopWidth};});
    assert.ok(geometry.inside&&geometry.border==="1px","caption inside field at "+width);
    assert.equal(await page.evaluate(()=>window.__invoiceReads||0),0);
    await page.locator(".report-workspace-nav-link.is-payment").click();
    await page.locator('[data-m7-invoice-key="fixture-open-invoice"]').waitFor();
    assert.equal(await page.locator("[data-m7-open-invoices] .m7-invoice-card").count(),1);
    await page.locator("[data-m7-invoice-history] > summary").click();
    await page.getByText("fixture-invoice",{exact:true}).waitFor();
    await page.locator('[data-m7-invoice-key="fixture-invoice"] .m7-invoice-more > summary').click();
    assert.equal(await page.locator('[data-m7-invoice-key="fixture-invoice"] .is-credit dd').innerText(),"—");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2,"invoice details overflow at "+width);
    assert.match(await page.locator("#merchantInvoiceActions").innerText(),/รอตรวจสอบหลักฐานธนาคาร/);
    assert.equal(await page.evaluate(()=>window.__invoiceReads),1);
    assert.equal(await page.locator(".report-settled-status-badge").count(),0);
    await page.evaluate(()=>{window.__emptyInvoice=true;});
    await page.locator("[data-m7-invoice-refresh]").click();
    await page.getByText("ยังไม่พบ Invoice ที่อ่านได้ในขณะนี้ ไม่ได้ยืนยันว่าไม่มีหนี้ค้าง").waitFor();
    await page.getByRole("button",{name:"ยุบทะเบียน Invoice"}).click();
    assert.equal(await page.locator("#merchantInvoiceActions").isVisible(),false);
    await page.locator('a[href="#reportPaymentHistoryDisclosure"]').click();
    await page.locator("#reportPaymentHistoryDisclosure .m7-merchant-payment-history-item").waitFor();
    assert.equal(await page.locator("#reportPaymentHistoryDisclosure").evaluate(el=>el.open),true);
    assert.match(await page.locator("#revenueSharePaymentHistory").innerText(),/590\.00/);
    assert.match(await page.locator("#revenueSharePaymentHistory").innerText(),/ไม่ใช่การยืนยัน Settlement/);
    await page.locator("#reportPaymentHistoryDisclosure").getByRole("button",{name:"รอตรวจ",exact:true}).click();
    await page.getByText("ไม่พบรายการชำระค่าบริการตามตัวกรองนี้",{exact:true}).waitFor();
    await page.evaluate(()=>{window.__historyFailure=true;});
    await page.locator("#reportPaymentHistoryDisclosure").getByRole("button",{name:"รีเฟรช",exact:true}).click();
    await page.getByText(/ยังอ่านทะเบียนรวมไม่ได้/).waitFor();
    await page.locator("#reportPaymentHistoryDisclosure > summary").click();
    assert.equal(await page.locator("#reportPaymentHistoryDisclosure").evaluate(el=>el.open),false);
    await page.locator("#reportOtherTotals > summary").click();
    assert.equal(await page.locator("#reportRelatedTitle").isVisible(),true);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2,"expanded overflow at "+width);
    assert.equal(await page.locator(".report-related-tile").count(),2);
    await page.locator(".report-membership-settings > summary").click();
    assert.equal(await page.locator(".report-membership-settings-body").isVisible(),true);
    assert.equal(await page.locator(".report-membership-terms-grid > div").count(),5);
    assert.equal(await page.locator(".report-membership-rule-list > li").count(),5);
    await page.locator(".report-membership-terms-grid").getByText("QR Payment / Stripe",{exact:true}).waitFor();
    assert.match(await page.locator(".report-membership-terms-grid").innerText(),/590\.00/);
    const consent=page.locator("[data-m7-owner-policy-acceptance]");
    const submit=consent.getByRole("button",{name:"ส่งคำขอให้ Superadmin อนุมัติ"});
    await submit.waitFor();
    assert.equal(await submit.isEnabled(),false);
    await consent.locator("select").selectOption("yearly");
    await consent.getByRole("checkbox").check();
    assert.equal(await submit.isEnabled(),true);
    await submit.click();
    await consent.getByText("ส่งคำขอแล้ว รอการอนุมัติของ Superadmin",{exact:true}).waitFor();
    assert.equal(await page.locator(".report-membership-verified-icon").count(),0);
    assert.equal(await page.locator("[data-m7-proposed-schedule]").count(),0);
    assert.equal(await consent.locator("select").count(),0);
    assert.match(await consent.locator("[data-merchant-membership-terms]").innerText(),/รายปี/);
    assert.match(await consent.locator("[data-merchant-membership-terms]").innerText(),/ยังไม่มีหลักฐานแพ็กเกจที่อนุมัติ/);

    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2,"membership overflow at "+width);
    await page.evaluate(()=>{window.__reportAmount=75;});
    await page.locator('[data-report-period="daily"]').click();
    await page.locator("#merchantLegacyPaymentWorkspace").waitFor();
    assert.match(await page.locator("#paymentAmountDue").innerText(),/75\.00/);
    assert.equal(await page.locator("#submitRevenueShareSlip").count(),0);
    assert.match(await page.locator("[data-platform-payment-rails]").innerText(),/QR Payment และ Stripe/);
    assert.equal(await page.locator("#merchantBillingWorkspace").count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2,"payable overflow at "+width);
    // Rendering branch only: use an explicitly synthetic certified policy
    // prop in this browser fixture. Never inject certification in production.
    await page.evaluate(()=>window.__renderMembershipFixture({tenantId:"another-tenant",kind:"ready",data:{sourceCertified:true}}));
    await page.locator(".report-membership-settings").waitFor();
    assert.equal(await page.locator(".report-membership-verified-icon").count(),0);
    await page.evaluate(()=>window.__renderMembershipFixture({tenantId:"fixture-tenant",kind:"ready",data:{sourceCertified:true,originalPlan:"monthly",originalMonthlyPriceCents:59000,deliveryThresholdCents:1000000,originalShareBasisPoints:500,firstActivatedOn:"2026-12-03",deliveryCycleStartDay:"2026-12-03",deliveryCycleEndDay:"2027-01-02"}}));
    const badge=page.getByRole("img",{name:"ยืนยันแพ็กเกจแล้ว"});
    await badge.waitFor();
    assert.equal(await badge.evaluate(el=>getComputedStyle(el).color),"rgb(23, 136, 213)");
    await page.locator(".report-membership-settings > summary").click();
    await page.getByText("03/12/2026",{exact:true}).waitFor();
    assert.equal(await page.locator("#m7-owner-plan").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+2);
    console.log("Responsive report PASS",width);
   } finally{await page.close();}
  }
 }finally{await browser?.close();await vite?.close();await rm(dir,{recursive:true,force:true});}
});
