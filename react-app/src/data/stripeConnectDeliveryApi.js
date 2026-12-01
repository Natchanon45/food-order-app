import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
const call=httpsCallable(functions,"getStripeConnectDeliveryAccount",{timeout:65000});
const base="api/tenant/stripe-connect/delivery/";
const routes={status:"status",onboarding:"onboarding","promptpay/request":"promptpay",sync:"sync"};
async function request(path,input={}){
 if(!path.startsWith(base)||!Object.hasOwn(routes,path.slice(base.length)))throw Error("CONNECT_ROUTE_INVALID");
 try{return await call({...input,action:routes[path.slice(base.length)]});}
 catch(error){error.response={data:{error:error.message}};throw error;}
}
export const stripeConnectDeliveryApi={get:path=>request(path),post:request};
