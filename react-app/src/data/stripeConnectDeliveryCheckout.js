import {clearPublicOrderIdIfMatches,preparePublicOrderId} from "@/data/publicStorefrontData";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
const callable=(name,timeout=25000)=>httpsCallable(functions,name,{timeout});
const availability=callable("getStripeConnectDeliveryAvailability");
const checkout=callable("createStripeConnectDeliveryCheckout",65000);
const status=callable("getStripeConnectDeliveryCustomerStatus");
const key=(tenantId,orderId)=>"penguin_stripe_checkout_cap:"+tenantId+":"+orderId;
function safeUrl(value){
 try{const u=new URL(value);return u.origin==="https://checkout.stripe.com"&&!u.username&&!u.password&&/^\/(c|g)\/pay\/cs_test_[A-Za-z0-9_]+$/.test(u.pathname)?u.href:"";}catch{return "";}
}
export async function getStripeAvailability(tenantId){
 const {data}=await availability({tenantId});
 return {ready:data?.environment==="sandbox"&&data.livePaymentsEnabled===false&&data.ready===true,
  available:data?.environment==="sandbox"&&data.livePaymentsEnabled===false&&data.available===true};
}
export async function startStripeDeliveryCheckout(tenant,order,retried=false){
 // No public payment status or amount is trusted. Preserve the original
 // order ID if the provider response is ambiguous.
 // Fail before initiating a provider session if browser storage is unavailable.
 sessionStorage.setItem(key(tenant.id,order.id)+":probe","1");
 sessionStorage.removeItem(key(tenant.id,order.id)+":probe");
 let data;
 try{({data}=await checkout({tenantId:tenant.id,slug:tenant.slug,orderId:order.id,order}));}
 catch(error){
  if(error?.code==="functions/failed-precondition"&&error?.message==="CONNECT_PREVIOUS_CHECKOUT_CLOSED"){
   clearPublicOrderIdIfMatches(tenant,"delivery-stripe",order.id);
   // Only one retry, after the backend independently proved no old session.
   if(!retried){
    const id=preparePublicOrderId(tenant,"delivery-stripe");
    if(id!==order.id)return startStripeDeliveryCheckout(tenant,{...order,id},true);
   }
  }
  if(error?.code==="functions/failed-precondition"&&error?.message==="CONNECT_CHECKOUT_REJECTED")clearPublicOrderIdIfMatches(tenant,"delivery-stripe",order.id);
  throw error;
 }
 const url=safeUrl(data?.checkoutUrl);
 if(data?.environment!=="sandbox"||data.orderId!==order.id||!url||!/^[a-f0-9]{64}$/.test(data.capability||""))
  throw Error("STRIPE_CHECKOUT_CAPABILITY_UNRECOVERABLE");
 sessionStorage.setItem(key(tenant.id,order.id),data.capability);
 return url;
}
export function hasStripeCheckout(tenantId,orderId){
 try{return /^[a-f0-9]{64}$/.test(sessionStorage.getItem(key(tenantId,orderId))||"");}catch{return false;}
}
export async function readStripeCheckout(tenantId,orderId){
 const capability=sessionStorage.getItem(key(tenantId,orderId))||"";
 if(!/^[a-f0-9]{64}$/.test(capability))return null;
 const {data}=await status({tenantId,orderId,capability});
 if(data?.order?.id!==orderId||data.order.tenantId!==tenantId||data.order.paymentMethod!=="stripe_connect")throw Error("STRIPE_STATUS_INVALID");
 return {...data,checkoutUrl:safeUrl(data.checkoutUrl)};
}

export function clearStripeAttempt(tenant,orderId){
 // Keep the read capability for historical receipt/expiry, but release only
 // the matching pending attempt after the authoritative terminal result.
 try{clearPublicOrderIdIfMatches(tenant,"delivery-stripe",orderId);}catch{}
}
