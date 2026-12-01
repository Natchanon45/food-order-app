import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
const call=httpsCallable(functions,"quickOrderPayment",{timeout:65000});
export async function quickOrderPayment(tenantId,displayId,action="status",extra={}){
 const response=await call({...extra,tenantId,displayId,action});
 const data=response.data;
 if(typeof data?.enabled!=="boolean"||!Array.isArray(data.methods))throw Error("POS_PAYMENT_RESPONSE_INVALID");
 return data;
}
