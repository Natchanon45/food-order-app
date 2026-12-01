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
 assert.equal(p.get("allowed_payment_method_types[0]"),"card");assert.equal(p.get("allowed_payment_method_types[1]"),"promptpay");
 assert.equal(p.get("expires_at"),"2100");assert.equal(p.has("payment_method_types[0]"),false);assert.equal(P.CHECKOUT_API_VERSION,"2026-09-30.endive");assert.doesNotMatch(p.toString(),/transfer_data|application_fee/);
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

test("self delivery Stripe uses authoritative route and fee; no courier quote or dispatch fields",()=>{
 const now=Date.now(),store={deliveryProvider:"self",storeLatitude:13.7,storeLongitude:100.5,deliveryMaxDistanceKm:10};
 const order={paymentMethod:"stripe_connect",deliveryProvider:"self",recipientName:"Test",recipientPhone:"0000000000",deliveryAddress:"Test address",
  deliveryLatitude:13.75,deliveryLongitude:100.5,deliveryZone:"distance-5-plus",deliveryBaseFee:50,deliveryFee:50,subtotalAmount:560,totalAmount:610,
  items:[{menuId:"menu-123456",name:"untrusted",qty:4,price:140}]};
 const menus=[{exists:true,data:()=>({name:"Canonical menu",price:140,active:true})}];
 const r={tenantId:d.tenantId,origin:{latitude:13.7,longitude:100.5},destination:{latitude:13.75,longitude:100.5},distanceMeters:7500,duration:"600s",updatedAt:{toMillis:()=>now-1000}};
 const route={exists:true,data:()=>r};
 const result=P.priceOrder(order,menus,null,store,d.tenantId,now,route);
 assert.equal(result.totalAmount,610);assert.equal(result.deliveryProvider,"self");assert.equal(result.deliveryZone,"distance-5-plus");
 assert.equal(result.deliveryFeeMode,"google_routes");assert.equal(result.deliveryDistanceKm,7.5);assert.equal(result.items[0].name,"Canonical menu");
 assert.equal(Object.keys(result).some(k=>k.startsWith("lalamove")),false);
 for(const patch of [{deliveryBaseFee:10,deliveryFee:10,totalAmount:570},{deliveryZone:"distance-0-2"},{totalAmount:609},{deliveryLatitude:13.76},{lalamoveQuotationId:"quote-123456"}])
  assert.throws(()=>P.priceOrder({...order,...patch},menus,null,store,d.tenantId,now,route));
 for(const patch of [{tenantId:"other-tenant"},{distanceMeters:11000},{updatedAt:{toMillis:()=>now-86400001}},{origin:{latitude:13.6,longitude:100.5}}])
  assert.throws(()=>P.priceOrder(order,menus,null,store,d.tenantId,now,{exists:true,data:()=>({...r,...patch})}));
 assert.throws(()=>P.priceOrder(order,menus,null,store,d.tenantId,now));
 assert.equal(P.priceOrder(order,menus,null,{deliveryProvider:"self",deliveryMaxDistanceKm:10},d.tenantId,now).deliveryFeeMode,"manual_fallback");
 assert.equal(P.deliveryReady({deliveryProvider:"self"},null,null,null),true);
 assert.equal(P.deliveryReady({deliveryProvider:"lalamove"},{accountMode:"fod_central",fodCentralApproved:true},null,{environment:"production",connectionVerifiedAt:1}),false);
 assert.equal(P.deliveryReady({deliveryProvider:"unknown"},null,null,null),false);
});
test("self delivery settlement preserves provider and creates one paid order after proof",async()=>{
 const f=fake({...d,order:{deliveryProvider:"self",totalAmount:355}});
 assert.equal(await P.settle(f.db,{event:e,session:s,intent:i}),"paid");
 assert.equal(f.order.deliveryProvider,"self");assert.equal(f.order.paymentMethod,"stripe_connect");
 assert.equal(f.order.paymentStatus,"paid");assert.equal(f.order.lalamoveQuotationId,undefined);
 assert.equal(await P.settle(f.db,{event:e,session:s,intent:i}),"duplicate");
});

test("provider diagnostics contain only safe tokens; ambiguous errors remain held",()=>{
 const e=C.providerFailure(400,{error:{type:"invalid_request_error",code:"parameter_unknown",param:"payment_method_types",message:"private provider payload"}},"req_fixture");
 assert.equal(e.definitiveReject,true);assert.equal(e.diagnostic.param,"payment_method_types");assert.doesNotMatch(JSON.stringify(e.diagnostic),/private provider payload/);
 for(const [status,type,code] of [[500,"api_error","parameter_unknown"],[429,"rate_limit_error","parameter_unknown"],[400,"idempotency_error","parameter_unknown"],[400,"invalid_request_error","unknown"]])
 assert.equal(C.providerFailure(status,{error:{type,code}}).definitiveReject,false);
 assert.equal(C.providerFailure(400,{error:{param:"secret with spaces"}}).diagnostic.param,null);
});

test("abandoned test checkout releases only after creation window and exhaustive read-only provider proof",async()=>{
 const now=Date.now(),old={...d,state:"reserved",sessionId:undefined,reconciliationRequired:true,reservedAtMs:now-11*60000};
 assert.equal(C.canCheckAbandoned(old,now),true);
 for(const patch of [{environment:"live"},{reconciliationRequired:false},{sessionId:d.sessionId},{reservedAtMs:now-60000},{state:"paid"}])assert.equal(C.canCheckAbandoned({...old,...patch},now),false);
 const empty={object:"list",data:[],has_more:false};
 assert.equal(await C.noProviderSession(old,async()=>empty,"test"),true);
 assert.equal(await C.noProviderSession(old,async()=>({...empty,data:[s]}),"test"),false);
 assert.equal(await C.noProviderSession(old,async()=>({...empty,data:[{...s,livemode:true}]}),"test"),false);
 assert.equal(await C.noProviderSession(old,async()=>({...empty,has_more:true}),"test"),false);
 const other={...s,id:"cs_test_other12345",metadata:{},client_reference_id:"different"};
 let pages=0;
 assert.equal(await C.noProviderSession(old,async(path)=>{pages++;if(pages===1)return {...empty,has_more:true,data:[other]};assert.match(path,/starting_after=/);return {...empty,data:[s]};},"test"),false);
 assert.equal(pages,2);
});
test("old draft is closed transactionally only if no canonical order exists",async()=>{
 const now=Date.now(),old={...d,state:"reserved",sessionId:undefined,reconciliationRequired:true,reservedAtMs:now-11*60000};
 let row=old,writes=0,canonical=false;
 const snap=()=>[{data:()=>row},{exists:canonical}];
 const db={collection(n){return {doc(){return n==="tenants"?{collection:()=>({doc:()=>({kind:"order"})})}:{kind:"draft"};}};},getAll:async()=>snap(),runTransaction(fn){return fn({getAll:async()=>snap(),update(ref,v){assert.equal(ref.kind,"draft");writes++;row={...row,...v};}})}};
 const args={tenantId:old.tenantId,orderId:old.orderId,accountId:old.accountId,key:"test",now,call:async()=>({object:"list",data:[],has_more:false})};
 assert.equal(await C.previousAttemptClosed(db,args),true);assert.equal(row.state,"failed");assert.equal(row.noSessionConfirmed,true);assert.equal(writes,1);
 assert.equal(await C.previousAttemptClosed(db,args),true);assert.equal(writes,1);
 canonical=true;assert.equal(await C.previousAttemptClosed(db,args),false);
});

test("stale account auto-refreshes from Stripe, caches fresh capability and fails closed on errors",async()=>{
 const now=Date.now(),key="sk_test_syntheticfixture";
 const account={object:"v2.core.account",id:d.accountId,livemode:false,dashboard:"full",identity:{country:"TH"},defaults:{responsibilities:{fees_collector:"stripe",losses_collector:"stripe"}},applied_configurations:["merchant"],configuration:{merchant:{capabilities:{card_payments:{status:"active"},promptpay_payments:{status:"active"},stripe_balance:{payouts:{status:"active"}}}}}};
 const A=require("../../functions/stripe-connect-delivery-account")._test;
 const stale={...A.validateAccount(account),lastCheckedUTC:new Date(now-46*60000).toISOString()};
 let row={...stale},calls=0;
 const ref={};const db={runTransaction:fn=>fn({get:async()=>({data:()=>row}),update(_r,p){row={...row,...p}},set(_r,p){row={...row,...p}}})};
 const readAccount=async(path)=>{assert.match(path,/^\/v2\/core\/accounts\//);calls++;return account;};
 assert.equal(P.accountReady(row),false);
 const refreshed=await C.refreshCachedAccount(db,ref,row,key,{now,readAccount});
 assert.equal(P.accountReady(refreshed),true);assert.equal(calls,1);
 assert.equal(P.accountReady(await C.refreshCachedAccount(db,ref,row,key,{now:Date.now(),readAccount})),true);assert.equal(calls,1);
 row={...stale};
 assert.equal(await C.refreshCachedAccount(db,ref,row,key,{now,readAccount:async()=>{throw Error("network");}}),null);
 assert.equal(row.lastCheckedUTC,stale.lastCheckedUTC);
 assert.equal(await C.refreshCachedAccount(db,ref,row,key,{now,readAccount}),null);assert.equal(calls,1);
 row={...stale};
 const revoked=structuredClone(account);revoked.configuration.merchant.capabilities.card_payments.status="inactive";
 const result=await C.refreshCachedAccount(db,ref,row,key,{now,readAccount:async()=>revoked});
 assert.equal(P.accountReady(result),false);assert.equal(row.chargesEnabled,false);
 assert.equal(await C.refreshCachedAccount(db,ref,{...stale,environment:"live"},key,{now,readAccount}),null);
});

test("Stripe email is prefilled only from signed verified Google customer claims",()=>{
 const auth={uid:"cust_"+"a".repeat(28),token:{firebase:{sign_in_provider:"custom"},customerContext:true,customerGoogle:true,customerEmail:"buyer.name+test@example.com"}};
 const email=C.verifiedGoogleCheckoutEmail(auth);
 assert.equal(email,"buyer.name+test@example.com");
 const p=P.checkoutBody(d,Date.now(),email);
 assert.equal(p.get("customer_email"),email);
 assert.equal([...p.keys()].filter(k=>k.includes("metadata")).some(k=>p.get(k)===email),false);
 for(const a of [undefined,{uid:"admin",token:{email_verified:true,email:"admin@example.com"}},{...auth,token:{...auth.token,customerGoogle:false}},{...auth,token:{...auth.token,firebase:{sign_in_provider:"google.com"}}}]){
  assert.equal(C.verifiedGoogleCheckoutEmail(a),"");
  assert.equal(P.checkoutBody(d,Date.now(),C.verifiedGoogleCheckoutEmail(a)).has("customer_email"),false);
 }
 for(const bad of ["", " buyer@example.com", "Name <buyer@example.com>", "buyer\r\n@example.com","a@b","a@b@example.com","x".repeat(255)+"@example.com"]){
  assert.equal(C.verifiedGoogleCheckoutEmail({...auth,token:{...auth.token,customerEmail:bad}}),"");
  assert.equal(P.checkoutBody(d,Date.now(),bad).has("customer_email"),false);
 }
 assert.equal(P.checkoutBody({...d,customerEmail:"forged@example.com"}).has("customer_email"),false);
});

test("checkout callable uses isolated storefront auth, including recovery retry",async()=>{
 const {readFileSync}=await import("node:fs");
 const auth=readFileSync("react-app/src/data/customerDeliveryData.js","utf8");
 const client=readFileSync("react-app/src/data/stripeConnectDeliveryCheckout.js","utf8");
 const page=readFileSync("react-app/src/pages/DeliveryPage.jsx","utf8");
 assert.match(auth,/await customerAuth.authStateReady\(\)/);
 assert.match(auth,/getFunctions\(customerApp, "asia-southeast1"\)/);
 assert.match(page,/startStripeDeliveryCheckout\(tenant,payload,callDeliveryCustomerStripeCheckout\)/);
 assert.match(client,/startStripeDeliveryCheckout\(tenant,\{\.\.\.order,id\},callCheckout,true\)/);
 assert.doesNotMatch(client,/customerEmail|customer_email/);
});
