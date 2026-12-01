import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {quickOrderPaymentPreference} from "../../react-app/src/data/quickOrderPaymentPreference.mjs";
const require=createRequire(import.meta.url),P=require("../../functions/quick-order-payment-policy");
const store={quickOrderElectronicPaymentMethod:"promptpay",deliveryStripeEnabled:true,promptPayId:"0810000000",promptPayName:"Test"};
const body={id:"walkin-fixture-1",displayId:"quick-order-fixture",paymentMethod:"promptpay",serviceType:"takeaway",items:[{menuId:"menu-test-1",qty:2}]};
const menus=new Map([["menu-test-1",{name:"Test",price:100,active:true}]]);
test("POS preference is independent of Delivery and unset legacy stores stay unchanged",()=>{
 for(const method of ["","promptpay","stripe_connect","invalid"]){const s={...store,quickOrderElectronicPaymentMethod:method};assert.equal(P.selectedMethod(s),quickOrderPaymentPreference(s));}
 assert.equal(P.selectedMethod({deliveryStripeEnabled:true}),"");
 assert.equal(P.priceCounterOrder(body,menus,store).totalAmount,200);
 assert.throws(()=>P.priceCounterOrder({...body,paymentMethod:"stripe_connect"},menus,store));
 assert.equal(P.priceCounterOrder({...body,paymentMethod:"stripe_connect"},menus,{...store,quickOrderElectronicPaymentMethod:"stripe_connect"}).totalAmount,200);
});
test("server prices locked restaurant bill; no arbitrary payment method, prices or retail display",()=>{
 for(const patch of [{displayId:"retail-register"},{items:[{menuId:"menu-test-1",qty:2,price:1}]},{items:[{menuId:"menu-test-1",qty:0}]},{tableCode:"01"}])assert.throws(()=>P.priceCounterOrder({...body,...patch},menus,store));
 assert.throws(()=>P.priceCounterOrder(body,new Map([["menu-test-1",{price:100,active:false}]]),store));
});
test("QR disappears after expiry or observation without treating either as settlement",()=>{
 const receiver=P.promptPayReceiver(store),scope={tenantId:"tenant-demo",displayId:body.displayId,receiverRevision:receiver.revision,stripeReady:true};
 const draft={tenantId:scope.tenantId,displayId:scope.displayId,orderId:body.id,billNo:"B261202-00001",method:"promptpay",state:"awaiting",amountSatang:20000,expiresAtMs:1000,receiverRevision:receiver.revision};
 assert.equal(P.paymentPresentation(draft,scope,999).payable,true);
 assert.equal(P.paymentPresentation(draft,scope,1000).payable,false);
 assert.equal(P.paymentPresentation(draft,scope,1000).state,"review");
 for(const state of ["observed","review","paid","cancelled"])assert.equal(P.paymentPresentation({...draft,state},scope,999).payable,false);
 assert.equal(P.paymentPresentation(draft,{...scope,receiverRevision:"changed"},999).payable,false);
 assert.equal(P.paymentPresentation(draft,{...scope,displayId:"other"},999),null);
 assert.equal(P.mayReplace({...draft,state:"expired"}),false);
 assert.equal(P.mayReplace({...draft,state:"paid",terminalVerified:true}),true);
 assert.equal(P.mayReplace({...draft,state:"paid",terminalVerified:true,reconciliationRequired:true}),false);
});
test("Stripe checkout is sandbox-only and no unverified paid status is implemented",()=>{
 const scope={tenantId:"tenant-demo",displayId:body.displayId,stripeReady:true};
 const draft={tenantId:scope.tenantId,displayId:scope.displayId,orderId:body.id,method:"stripe_connect",state:"checkout_open",amountSatang:20000,expiresAtMs:1000,environment:"test"};
 assert.equal(P.paymentPresentation(draft,scope,999).payable,true);
 assert.equal(P.paymentPresentation({...draft,environment:"live"},scope,999).payable,false);
 assert.equal(P.paymentPresentation(draft,{...scope,stripeReady:false},999).payable,false);
});
test("Admin stores preference explicitly as not activated; restaurant display reuses Delivery artwork only",()=>{
 const admin=readFileSync("react-app/src/pages/AdminPage.jsx","utf8"),display=readFileSync("react-app/src/components/PosCustomerDisplayPayment.jsx","utf8");
 assert.match(admin,/quickOrderElectronicPaymentMethod:quickOrderPaymentPreference\(s\)/);
 assert.match(admin,/ระบบยืนยันการรับชำระหน้าร้านรูปแบบใหม่ยังไม่เปิดใช้งาน/);
 assert.match(display,/displayId\?\.startsWith\("quick-order-"\)/);
 assert.match(display,/<ThaiPaymentQR key=\{payload\}/);
});
