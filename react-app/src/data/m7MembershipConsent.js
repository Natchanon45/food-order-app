import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
const sha=/^[a-f0-9]{64}$/;
const validPrice=p=>p?.currency==="THB"&&["monthlyPrice","annualPrice","deliveryThreshold","deliveryShareRate","monthlySlipQuota"].every(k=>typeof p[k]==="number"&&Number.isFinite(p[k])&&p[k]>=0);
export function validateMembershipConsent(data,tenantId){
 if(data?.ok!==true||data.tenantId!==tenantId||data.mode!=="consent_only"||data.sourceCertified!==false||
 data.activationReady!==false||data.membershipTransitionApplied!==false||data.canIssueRealInvoice!==false||data.canSettleMoney!==false||
 typeof data.writeEnabled!=="boolean"||!Array.isArray(data.offers)||data.offers.length>2||
 data.offers.some(o=>o.tenantId!==tenantId||!["monthly","yearly"].includes(o.planCode)||!sha.test(o.offerDigest)||!validPrice(o.price)||o.termsOnly!==true||o.noRetroactiveBilling!==true)||
 data.latest!==null&&(!data.latest||typeof data.latest.requestId!=="string"||!["pending","rejected"].includes(data.latest.status)||!validPrice(data.latest.price)||!sha.test(data.latest.offerDigest)))
 throw Error("M7_CONSENT_UNVERIFIED");
 if(data.proposedSchedule!=null){
  const s=data.proposedSchedule;
  const day=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
  if(data.latest?.status!=="pending"||s.hypothetical!==true||s.issued!==false||s.canChangeAccess!==false||
    !["proposedEffectiveOn","trialStart","trialEnd","firstPaidDay","firstPaidTermEnd","firstDeliveryCycleEnd"].every(k=>day(s[k]))||
    s.proposedEffectiveOn!==s.trialStart||s.trialStart>s.trialEnd||s.trialEnd>=s.firstPaidDay||s.firstPaidDay>s.firstPaidTermEnd)
   throw Error("M7_CONSENT_SCHEDULE_UNVERIFIED");
 }
 return data;
}
async function invoke(name,tenantId,input){const {data}=await httpsCallable(functions,name)(input);return validateMembershipConsent(data,tenantId);}
export const readOwnMembershipConsent=id=>invoke("getOwnM7MembershipConsent",id,{});
export const readPlatformMembershipConsent=id=>invoke("getPlatformM7MembershipConsent",id,{tenantId:id});
export const submitMembershipConsent=(id,offer)=>invoke("submitOwnM7MembershipConsent",id,{planCode:offer.planCode,offerDigest:offer.offerDigest,accepted:true});
export const rejectMembershipConsent=(id,requestId,note)=>invoke("reviewPlatformM7MembershipConsent",id,{tenantId:id,requestId,action:"reject",note});
