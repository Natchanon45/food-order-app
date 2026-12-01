// In-memory, short-lived context for the order just committed by the
// authoritative callable. Never use history state or persistent storage as
// proof of a successful checkout. Direct visits resolve normally.
let handoff=null;
export function rememberDeliveryCheckout({tenant,settings,orderId},now=Date.now()){
 handoff={tenant,settings,orderId,at:now};
 const current=handoff;
 setTimeout(()=>{if(handoff===current)handoff=null;},30000);
}
export function readDeliveryCheckout({slug,tenantId,orderId},now=Date.now()){
 const h=handoff;
 return h&&now>=h.at&&now-h.at<30000&&h.tenant?.id===tenantId&&
  h.tenant?.slug===slug&&h.orderId===orderId?h:null;
}
