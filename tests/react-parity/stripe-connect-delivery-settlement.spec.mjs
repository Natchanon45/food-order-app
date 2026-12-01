import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createHmac} from "node:crypto";
const require=createRequire(import.meta.url);
const P=require("../../functions/stripe-connect-delivery-settlement");
const C=require("../../functions/stripe-connect-delivery-checkout")._test;
const d={environment:"test",tenantId:"tenant-123456",orderId:"order-123456",slug:"test-shop",paymentId:"a".repeat(64),
 accountId:"acct_test123456",billNo:"B261202-00001",amountSatang:35500,sessionId:"cs_test_123456789",state:"checkout_open",order:{totalAmount:355}};
const s={object:"checkout.session",id:d.sessionId,livemode:false,mode:"payment",currency:"thb",amount_total:d.amountSatang,
 client_reference_id:d.paymentId,metadata:P.metadata(d),status:"complete",payment_status:"paid",payment_intent:"pi_123456789"};
const i={object:"payment_intent",id:s.payment_intent,livemode:false,status:"succeeded",currency:"thb",amount:d.amountSatang,amount_received:d.amountSatang,metadata:P.metadata(d)};
const e={object:"event",id:"evt_123456789",account:d.accountId,livemode:false,type:"checkout.session.completed",data:{object:s}};
test("test-only direct checkout request has exact amount and no platform transfer",()=>{
 const p=P.checkoutBody(d,0);assert.equal(p.get("line_items[0][price_data][unit_amount]"),"35500");
 assert.equal(p.get("payment_method_types[0]"),"card");assert.equal(p.get("payment_method_types[1]"),"promptpay");
 assert.equal(p.get("expires_at"),"2100");assert.doesNotMatch(p.toString(),/transfer_data|application_fee/);
 assert.equal(P.checkoutUrl("https://checkout.stripe.com/c/pay/cs_test_123#abc"),"https://checkout.stripe.com/c/pay/cs_test_123#abc");
 assert.equal(P.checkoutUrl("https://checkout.stripe.com.evil.test/c/pay/cs_test_123"),"");
});
test("verify connected account, amount, payment intent, mode, bill and metadata",()=>{
 assert.equal(P.eventOutcome(d,e),"paid");assert.equal(P.paidProof(d,s,i),true);
 for(const patch of [{account:"acct_other123456"},{livemode:true}])assert.equal(P.eventOutcome(d,{...e,...patch}),"reject");
 for(const patch of [{amount_total:35499},{metadata:{...s.metadata,billNo:"B261202-00002"}},{id:"cs_test_other12345"},{currency:"usd"}])assert.equal(P.eventOutcome(d,{...e,data:{object:{...s,...patch}}}),"reject");
 for(const patch of [{amount_received:35499},{status:"processing"},{livemode:true},{transfer_data:{destination:"acct_x"}}])assert.equal(P.paidProof(d,s,{...i,...patch}),false);
 assert.equal(P.eventOutcome(d,{...e,data:{object:{...s,payment_status:"unpaid"}}}),"pending");
});
function fake(draft=d){
 let row={...draft},order=null,writes=0;
 const db={collection(n){return {doc(){return n==="tenants"?{collection:()=>({doc:()=>({kind:"order"})})}:{kind:"draft"};}};},runTransaction(fn){return fn({getAll:async()=>[{exists:true,data:()=>row},{exists:!!order}],create(ref,v){assert.equal(ref.kind,"order");assert.equal(order,null);order=v;writes++;},update(ref,v){assert.equal(ref.kind,"draft");row={...row,...v};}})}};
 return {db,get order(){return order},get row(){return row},get writes(){return writes}};
}
test("one canonical paid order only after independent provider proof; replays cannot duplicate",async()=>{
 const f=fake();
 assert.equal(await P.settle(f.db,{event:e,session:s,intent:{...i,amount_received:0}}),"rejected");assert.equal(f.writes,0);
 assert.equal(await P.settle(f.db,{event:e,session:s,intent:i}),"paid");assert.equal(f.order.paymentStatus,"paid");assert.equal(f.order.stripeEnvironment,"test");
 assert.equal(await P.settle(f.db,{event:e,session:s,intent:i}),"duplicate");assert.equal(f.writes,1);
});
test("expired checkout does not create an order; later paid anomaly requires review",async()=>{
 const f=fake();
 const expired={...e,type:"checkout.session.expired",data:{object:{...s,status:"expired",payment_status:"unpaid"}}};
 assert.equal(await P.settle(f.db,{event:expired}),"expired");
 assert.equal(await P.settle(f.db,{event:e,session:s,intent:i}),"review");assert.equal(f.row.reconciliationRequired,true);assert.equal(f.writes,0);
});
test("separate test webhook signature and fail-closed runtime gate",()=>{
 const secret="whsec_syntheticfixture1234567",body=Buffer.from(JSON.stringify(e)),t=1000;
 const sig="t="+t+",v1="+createHmac("sha256",secret).update(t+".").update(body).digest("hex");
 assert.equal(P.verifyWebhook(body,sig,secret,t),true);
 assert.equal(P.verifyWebhook(body,sig,"whsec_otherfixture123456789",t),false);
 assert.equal(P.verifyWebhook(body,sig,secret,t+301),false);
 const env={GCLOUD_PROJECT:"chat-45754",PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID:d.tenantId};
 assert.equal(C.envReady(env,"sk_test_syntheticfixture",secret),false);
 assert.equal(C.envReady({...env,PENGUIN_STRIPE_CONNECT_DELIVERY_ENABLED:"1"},"sk_live_syntheticfixture",secret),false);
});

test("server quote and menu price must match, only sandbox courier, no platform fee",()=>{
 const now=Date.now(),order={paymentMethod:"stripe_connect",deliveryProvider:"lalamove",recipientName:"Test",recipientPhone:"0000000000",deliveryAddress:"Test address",
  deliveryLatitude:13.75,deliveryLongitude:100.5,deliveryBaseFee:55,deliveryFee:55,subtotalAmount:300,totalAmount:355,lalamoveQuotationId:"quote-123456",
  items:[{menuId:"menu-123456",name:"untrusted",qty:2,price:150}]};
 const menus=[{exists:true,data:()=>({name:"Canonical menu",price:150,active:true})}];
 const q={tenantId:d.tenantId,quotationId:order.lalamoveQuotationId,paymentMethod:"promptpay",latitude:13.75,longitude:100.5,fee:55,distanceKm:4,expiresAt:new Date(now+120000).toISOString(),specialRequests:[]};
 const quote={exists:true,data:()=>q},store={deliveryProvider:"lalamove",deliveryMaxDistanceKm:10};
 const result=P.priceOrder(order,menus,quote,store,d.tenantId,now);
 assert.equal(result.items[0].name,"Canonical menu");assert.equal(result.totalAmount,355);
 assert.throws(()=>P.priceOrder({...order,totalAmount:354},menus,quote,store,d.tenantId,now));
 assert.throws(()=>P.priceOrder({...order,deliveryProvider:"self"},menus,quote,store,d.tenantId,now));
 assert.throws(()=>P.priceOrder(order,menus,{...quote,data:()=>({...q,specialRequests:["CASH_ON_DELIVERY"]})},store,d.tenantId,now));
 assert.equal(P.sandboxCourier({accountMode:"fod_central",fodCentralApproved:true},{},{environment:"production",connectionVerifiedAt:1}),false);
 assert.equal(P.sandboxCourier({accountMode:"fod_central",fodCentralApproved:true},{},{environment:"sandbox",connectionVerifiedAt:1}),true);
});
