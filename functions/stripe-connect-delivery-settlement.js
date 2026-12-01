"use strict";
// SC3/SC4 pay-first port: private draft until verified settlement. This
// module is deliberately not wired to public checkout until the isolated
// Connect webhook and customer recovery flow are installed and verified.
const {createHash,randomBytes}=require("node:crypto");
const {FieldValue}=require("firebase-admin/firestore");
const qr=require("./payment-companion-qr-policy");
const {verifyWebhook}=require("./stripe-wallet-sandbox-policy");
const {getDeliveryOpeningStatus}=require("./delivery-opening-hours");
const {prepareRestaurantBillNumber}=require("./restaurant-bill-number");
const ID=qr.ID, ACCOUNT=/^acct_[A-Za-z0-9]{8,240}$/, SESSION=/^cs_test_[A-Za-z0-9]{8,240}$/, INTENT=/^pi_[A-Za-z0-9]{8,240}$/;
const BILL=/^B\d{6}-\d{5,10}$/;
const PURPOSE="penguin_connect_delivery";
const CHECKOUT_API_VERSION="2026-09-30.endive";
const EVENTS=["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired"];
const origin="https://penguin-food.web.app";
const requireThat=(condition,message)=>{if(!condition)throw Error(message);};
function metadata(d){
 return {purpose:PURPOSE,tenantId:d.tenantId,orderId:d.orderId,paymentId:d.paymentId,billNo:d.billNo};
}
function bound(d,m){return Object.entries(metadata(d)).every(([k,v])=>m?.[k]===v);}
function validDraft(d){
 return d?.environment==="test"&&ID.test(d.tenantId||"")&&ID.test(d.orderId||"")&&
  /^[a-f0-9]{64}$/.test(d.paymentId||"")&&BILL.test(d.billNo||"")&&ACCOUNT.test(d.accountId||"")&&
  Number.isSafeInteger(d.amountSatang)&&d.amountSatang>0&&d.amountSatang<=100000000;
}
function validCheckoutEmail(email){
 return typeof email==="string"&&email.length<=254&&email===email.trim()&&
 /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email)&&
 !email.split("@")[0].startsWith(".")&&!email.split("@")[0].endsWith(".")&&!email.includes("..");
}
function checkoutBody(d,now=Date.now(),verifiedEmail=""){
 requireThat(validDraft(d)&&/^[a-z0-9][a-z0-9_-]{0,127}$/.test(d.slug||""),"CONNECT_DRAFT_INVALID");
 const url=origin+"/s/"+encodeURIComponent(d.slug)+"/delivery/success?order="+encodeURIComponent(d.orderId);
 const p=new URLSearchParams({mode:"payment",expires_at:String(Math.floor(now/1000)+35*60),
  "line_items[0][price_data][currency]":"thb","line_items[0][price_data][unit_amount]":String(d.amountSatang),
  "line_items[0][price_data][product_data][name]":"Delivery "+d.billNo,"line_items[0][quantity]":"1",
  "allowed_payment_method_types[0]":"card","allowed_payment_method_types[1]":"promptpay",
  client_reference_id:d.paymentId,success_url:url,cancel_url:url});
 if(validCheckoutEmail(verifiedEmail))p.set("customer_email",verifiedEmail);
 for(const [k,v] of Object.entries(metadata(d))){p.set("metadata["+k+"]",v);p.set("payment_intent_data[metadata]["+k+"]",v);}
 return p;
}
function checkoutUrl(value){
 let u;try{u=new URL(value);}catch{return "";}
 return u.origin==="https://checkout.stripe.com"&&!u.username&&!u.password&&/^\/(c|g)\/pay\/cs_test_[A-Za-z0-9_]+$/.test(u.pathname)?u.href:"";
}
function sessionBound(d,s){
 return validDraft(d)&&SESSION.test(d.sessionId||"")&&s?.object==="checkout.session"&&
  s.id===d.sessionId&&s.livemode===false&&s.mode==="payment"&&s.currency==="thb"&&
  s.amount_total===d.amountSatang&&s.client_reference_id===d.paymentId&&bound(d,s.metadata);
}
function paidProof(d,s,i){
 return sessionBound(d,s)&&s.status==="complete"&&s.payment_status==="paid"&&
  INTENT.test(i?.id||"")&&s.payment_intent===i.id&&i.object==="payment_intent"&&
  i.livemode===false&&i.status==="succeeded"&&i.currency==="thb"&&i.amount===d.amountSatang&&
  i.amount_received===d.amountSatang&&bound(d,i.metadata)&&!i.transfer_data&&!i.application_fee_amount;
}
function eventOutcome(d,event){
 const s=event?.data?.object;
 if(event?.object!=="event"||event.livemode!==false||event.account!==d.accountId||!EVENTS.includes(event.type)||
  !sessionBound(d,s)||!/^evt_[A-Za-z0-9]+$/.test(event.id||""))return "reject";
 if(event.type==="checkout.session.expired")return s.status==="expired"&&s.payment_status==="unpaid"?"expired":"reject";
 if(event.type==="checkout.session.async_payment_failed")return s.payment_status==="unpaid"?"failed":"reject";
 if(s.payment_status!=="paid")return "pending";
 return s.status==="complete"&&INTENT.test(s.payment_intent||"")?"paid":"reject";
}
function accountReady(a,now=Date.now()){
 const checked=Date.parse(a?.lastCheckedUTC||"");
 return a?.environment==="test"&&ACCOUNT.test(a.accountId||"")&&a.accountApiVersion==="accounts_v2"&&
  a.country==="TH"&&a.currency==="THB"&&a.chargesEnabled===true&&a.payoutsEnabled===true&&a.promptpayStatus==="active"&&
  Number.isFinite(checked)&&checked<=now&&now-checked<=30*60*1000;
}
function sandboxCourier(pub,priv,platform){const mode=pub?.accountMode;return mode==="partner"||mode==="tenant"?priv?.environment==="sandbox"&&Boolean(priv.connectionVerifiedAt||pub.tenantConnectionVerifiedAt):mode==="fod_central"&&pub.fodCentralApproved===true&&platform?.environment==="sandbox"&&Boolean(platform.connectionVerifiedAt);}
function deliveryReady(store,pub,priv,platform){const provider=store?.deliveryProvider||"self";return provider==="self"||(provider==="lalamove"&&sandboxCourier(pub,priv,platform));}
function listenerReady(c,tenantId){return c?.enabled===true&&c.environment==="test"&&c.tenantId===tenantId&&/^we_[A-Za-z0-9]+$/.test(c.webhookEndpointId||"")&&c.webhookUrl==="https://asia-southeast1-chat-45754.cloudfunctions.net/stripeConnectDeliveryWebhook"&&c.signatureVerified===true;}
function priceOrder(order,menus,quote,store,tenantId,now,route=null){
 requireThat(order?.paymentMethod==="stripe_connect"&&["self","lalamove"].includes(order.deliveryProvider)&&order.deliveryProvider===(store.deliveryProvider||"self")&&
  !order.paymentSlipPath&&!order.paymentQrMode&&!order.bankTransferReviewFlow&&!order.paymentReviewRequired&&
  Array.isArray(order.items)&&order.items.length>0&&order.items.length<=60&&
  typeof order.recipientName==="string"&&order.recipientName.trim()&&typeof order.recipientPhone==="string"&&order.recipientPhone.trim()&&
  typeof order.deliveryAddress==="string"&&order.deliveryAddress.trim()&&
  Number.isFinite(order.deliveryLatitude)&&Math.abs(order.deliveryLatitude)<=90&&
  Number.isFinite(order.deliveryLongitude)&&Math.abs(order.deliveryLongitude)<=180&&
  !(order.deliveryLatitude===0&&order.deliveryLongitude===0),"CONNECT_ORDER_INVALID");
 const courier=order.deliveryProvider==="lalamove";
 let base,zone,details;
 if(courier){
  const q=quote?.data?.()||{};
  requireThat(Array.isArray(q.specialRequests)&&!q.specialRequests.includes("CASH_ON_DELIVERY")&&Number.isFinite(q.distanceKm)&&q.distanceKm>0&&
   (!(Number(store.deliveryMaxDistanceKm)>0)||q.distanceKm<=Number(store.deliveryMaxDistanceKm)),"CONNECT_QUOTE_INVALID");
  base=q.fee;zone={id:"lalamove",label:"Lalamove"};
  details={deliveryFeeMode:"lalamove_quotation",deliveryDistanceKm:q.distanceKm,
   lalamoveQuotationId:q.quotationId,lalamoveQuotationExpiresAt:q.expiresAt,lalamoveCurrency:"THB",
   lalamoveDispatchRequiresApproval:true,lalamoveCodEnabled:false,lalamoveCodAmount:0};
 }else{
  requireThat(!order.lalamoveQuotationId&&!order.lalamoveCodEnabled,"CONNECT_SELF_DELIVERY_INVALID");
  const routes=require("./google-delivery").__test;
  if(Number.isFinite(store.storeLatitude)&&Number.isFinite(store.storeLongitude)){
   const r=route?.data?.()||{},at=r.updatedAt?.toMillis?.()||0;
   requireThat(route?.exists&&r.tenantId===tenantId&&at>0&&at<=now&&now-at<86400000&&
    r.origin?.latitude===store.storeLatitude&&r.origin?.longitude===store.storeLongitude&&
    r.destination?.latitude===order.deliveryLatitude&&r.destination?.longitude===order.deliveryLongitude,"CONNECT_ROUTE_REQUIRED");
   const result=routes.routeResult(r,store);
   requireThat(result.inRange&&result.zone,"CONNECT_ROUTE_REQUIRED");
   zone=result.zone;details={deliveryFeeMode:"google_routes",deliveryDistanceMeters:result.distanceMeters,
    deliveryDistanceKm:result.distanceKm,deliveryDurationSeconds:result.durationSeconds,deliveryRouteProvider:"google_routes"};
  }else{
   zone=routes.deliveryZones(store).find(x=>x.id===order.deliveryZone&&x.id!=="pickup");
   requireThat(zone,"CONNECT_ROUTE_REQUIRED");
   details={deliveryFeeMode:"manual_fallback"};
  }
  base=zone.fee;
  requireThat(typeof order.deliveryBaseFee==="number"&&Number.isFinite(Number(base))&&Number(base)>=0&&
   order.deliveryBaseFee===Number(base)&&order.deliveryZone===zone.id,"CONNECT_SELF_DELIVERY_FEE_CHANGED");
 }
 const priced=qr.verifyPublicQrOrder({...order,tenantId},menus,quote,store,now,"promptpay");
 return {recipientName:order.recipientName.trim().slice(0,150),recipientPhone:order.recipientPhone.trim().slice(0,30),
  deliveryAddress:order.deliveryAddress.trim().slice(0,500),deliveryLatitude:order.deliveryLatitude,deliveryLongitude:order.deliveryLongitude,
  deliveryProvider:order.deliveryProvider,deliveryZone:zone.id,deliveryZoneLabel:zone.label,deliveryBaseFee:Number(base),
  deliveryFee:priced.feeSatang/100,deliveryFeeDiscount:Number(base)-priced.feeSatang/100,
  deliveryPromotionDiscount:priced.discountSatang/100,discountAmount:priced.discountSatang/100,
  subtotalAmount:priced.foodSatang/100,totalAmount:priced.totalSatang/100,...details,
  note:String(order.note||"").slice(0,300),items:order.items.map((item,i)=>({menuId:item.menuId,
    name:String(menus[i].data().name||""),price:item.isGift===true?0:Number(menus[i].data().price),
    qty:item.qty,note:String(item.note||"").slice(0,300),cancelled:false,...(item.isGift===true?{isGift:true}:{})}))};
}
// Draft is private: no canonical order, notification, revenue or dispatch
// exists until verified settlement. Preserve counter allocation and pricing
// in the same transaction. Caller must implement merchant opt-in + webhook gate.
async function reserve(db,{tenantId,orderId,slug,order,now=Date.now()}){
 requireThat(ID.test(tenantId||"")&&ID.test(orderId||"")&&["self","lalamove"].includes(order?.deliveryProvider)&&(order.deliveryProvider==="self"||ID.test(order.lalamoveQuotationId||""))&&
  Array.isArray(order?.items)&&order.items.length<=60&&order.items.every(i=>ID.test(i?.menuId||"")),"CONNECT_ORDER_INVALID");
 const tenant=db.collection("tenants").doc(tenantId),draft=db.collection("stripeConnectDeliveryDrafts").doc(tenantId+"_"+orderId);
 const account=db.collection("stripeConnectDeliveryAccounts").doc(tenantId),canonical=tenant.collection("orders").doc(orderId);
 const token=randomBytes(32).toString("hex"),paymentId=randomBytes(32).toString("hex");
 return db.runTransaction(async tx=>{
  const menuIds=[...new Set(order.items.map(i=>i.menuId))];
  const courier=order.deliveryProvider==="lalamove";
  const [snapshots,allocation]=await Promise.all([tx.getAll(tenant,tenant.collection("settings").doc("store"),account,draft,canonical,db.collection("stripeConnectDeliveryControl").doc("sandbox"),tenant.collection("settings").doc("lalamove"),tenant.collection("privateSettings").doc("lalamove"),db.collection("platformPrivateSettings").doc("lalamove"),
   ...menuIds.map(i=>tenant.collection("menus").doc(i)),...(courier?[tenant.collection("deliveryCheckoutQuotes").doc(order.lalamoveQuotationId)]:[])),prepareRestaurantBillNumber(tx,tenant,new Date(now))]);
  const [t,s,a,existing,existingOrder,control,pub,priv,platform,...rest]=snapshots;
  const uniqueMenus=rest.slice(0,menuIds.length),q=courier?rest[menuIds.length]:null;
  const menus=order.items.map(item=>uniqueMenus[menuIds.indexOf(item.menuId)]);
  const td=t.data()||{},store=s.data()||{},acct=a.data()||{};
  requireThat(!existing.exists&&!existingOrder.exists,"CONNECT_ATTEMPT_ALREADY_RESERVED");
  requireThat(t.exists&&s.exists&&td.active===true&&["both","restaurant_cafe"].includes(td.businessType||"both")&&
   !td.operationalSuspended&&!td.revenueShareSuspended&&!td.hybridBillingSuspended&&
   !["expired","suspended"].includes(String(td.subscriptionStatus||"").toLowerCase())&&td.status!=="suspended"&&
   getDeliveryOpeningStatus(store,new Date(now)).open&&store.deliveryStripeEnabled===true&&
   accountReady(acct,now)&&listenerReady(control.data(),tenantId)&&deliveryReady(store,pub.data(),priv.data(),platform.data()) ,"CONNECT_STORE_UNAVAILABLE");
  requireThat((td.slug||store.slug)===slug,"CONNECT_STORE_MISMATCH");
  requireThat(order.deliveryProvider===(store.deliveryProvider||"self"),"CONNECT_STORE_PROVIDER_CHANGED");
  const route=!courier&&Number.isFinite(store.storeLatitude)&&Number.isFinite(store.storeLongitude)
   ?await tx.get(db.collection("deliveryRouteCache").doc(require("./delivery-notification-intake").routeKey(tenantId,store,order))):null;
  const priced=priceOrder(order,menus,q,store,tenantId,now,route),billNo=allocation.commit();
  const record={environment:"test",tenantId,orderId,slug,billNo,paymentId,accountId:acct.accountId,amountSatang:qr.satang(priced.totalAmount),
   state:"reserved",checkoutRequestVersion:CHECKOUT_API_VERSION,capabilityDigest:createHash("sha256").update(token).digest("hex"),capabilityExpiresMs:now+30*60000,
   reservedAtMs:now,order:priced};
  tx.create(draft,record);
  return {record,token};
 });
}
// Called only after a signed event and independent provider retrieval. All
// event replays and competing terminal states resolve transactionally.
async function settle(db,{event,session,intent}){
 const m=event?.data?.object?.metadata||{};
 if(m.purpose!==PURPOSE||!ID.test(m.tenantId||"")||!ID.test(m.orderId||""))return "ignored";
 const ref=db.collection("stripeConnectDeliveryDrafts").doc(m.tenantId+"_"+m.orderId);
 const orderRef=db.collection("tenants").doc(m.tenantId).collection("orders").doc(m.orderId);
 return db.runTransaction(async tx=>{
  const [snap,order]=await tx.getAll(ref,orderRef);
  if(!snap.exists)return "unknown";
  const d=snap.data();
  const outcome=eventOutcome(d,event);
  if(outcome==="reject")return "rejected";
  if(outcome==="pending")return "pending";
  if(d.state==="paid")return "duplicate";
  if(["expired","failed"].includes(d.state)){
   if(outcome==="paid")tx.update(ref,{reconciliationRequired:true});
   return outcome==="paid"?"review":"duplicate";
  }
  if(d.state!=="checkout_open"||order.exists)return "review";
  if(outcome!=="paid"){tx.update(ref,{state:outcome,terminalEventId:event.id,updatedAt:FieldValue.serverTimestamp()});return outcome;}
  if(!paidProof(d,session,intent)||event.data.object.payment_intent!==intent.id)return "rejected";
  const o=d.order;
  requireThat(qr.satang(o.totalAmount)===d.amountSatang,"CONNECT_DRAFT_AMOUNT_MISMATCH");
  tx.create(orderRef,{...o,id:d.orderId,billNo:d.billNo,tenantId:d.tenantId,shopId:d.tenantId,orderType:"delivery",tableCode:"DELIVERY",tableName:"",tableToken:"",
   paymentMethod:"stripe_connect",paymentStatus:"paid",status:"pending",stripeEnvironment:"test",stripePaymentVerified:true,
   stripePaymentIntentId:intent.id,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),paidAt:FieldValue.serverTimestamp()});
  tx.update(ref,{state:"paid",paymentIntentId:intent.id,terminalEventId:event.id,updatedAt:FieldValue.serverTimestamp()});
  return "paid";
 });
}
module.exports={validCheckoutEmail,CHECKOUT_API_VERSION,deliveryReady,sandboxCourier,listenerReady,metadata,checkoutBody,checkoutUrl,sessionBound,paidProof,eventOutcome,accountReady,priceOrder,reserve,settle,verifyWebhook};
