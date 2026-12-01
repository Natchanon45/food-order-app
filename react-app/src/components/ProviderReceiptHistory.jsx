import {httpsCallable} from "firebase/functions";
import {useAuth} from "@/auth/AuthProvider";
import {providerReceiptActorKey} from "@/data/providerReceiptHistory.mjs";
import {functions} from "@/firebase/client";
import {ProviderReceiptHistoryView} from "./ProviderReceiptHistoryView";
import "@/ui/payment-companion.css";
import "@/ui/merchant-companion-observer.css";

const loadHistory=data=>httpsCallable(functions,"getProviderReceiptHistory")(data).then(r=>r.data);
export function ProviderReceiptHistory({scope}){
 const actorKey=providerReceiptActorKey(scope,useAuth());
 if(!actorKey)return null;
 return <ProviderReceiptHistoryView key={actorKey} scope={scope} loadHistory={loadHistory}/>;
}
