import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";

export async function readMerchantCompanionObserver(){
 const {data}=await httpsCallable(functions,"getMerchantCompanionObserver")({});
 if(!data||data.paymentVerified!==false||data.canReleaseKitchen!==false||
    !Array.isArray(data.devices)||!Array.isArray(data.items)||data.items.length>50||
    data.items.some(x=>x.paymentVerified!==false)||!Array.isArray(data.matches)||
    data.matches.some(x=>x.paymentVerified!==false)||
    !data.receiver)throw Error("COMPANION_OBSERVER_UNCONFIRMED");
 return {deviceResponse:{data:{devices:data.devices}},noticeResponse:{data:{items:data.items}},
  matchResponse:{data:{items:data.matches,source:data.matchStatus}},
  receiverResponse:{data:data.receiver},lkResponse:data.lkHistory?{data:data.lkHistory}:null};
}
