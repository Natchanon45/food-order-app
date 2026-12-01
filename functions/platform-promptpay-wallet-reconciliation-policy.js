"use strict";
// Pure preflight for future BANK-AUTHORITATIVE settlement adapter.
// No receipt adapter, device transport, callable, Firestore writes or credit.
// Never pass a phone observation, customer request, or test event as bank proof.
const {bankReferenceClaimIds}=require("./finance-slip-claims");
const {exactSatang}=require("./wallet-unified-history-policy");
const {stateAt}=require("./platform-promptpay-wallet-request-policy");
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const TENANT=/^[A-Za-z0-9_-]{1,128}$/;
const SHA=/^[a-f0-9]{64}$/;
const deny=reason=>({eligible:false,reason,postedToRealWallet:false});
function preflight({request,hold,evidence,existingClaimIds,existingTopup,existingLedger,wallet,now=Date.now()}={}){
 if(!Number.isSafeInteger(now)||!request||!UUID.test(request.id||"")||!TENANT.test(request.tenantId||"")||
    !SHA.test(request.receiverFingerprint||"")||request.currency!=="THB"||
    !Number.isSafeInteger(request.amountSatang)||request.amountSatang<1000||request.amountSatang>99999999||
    !Number.isSafeInteger(request.createdAtMs)||!Number.isSafeInteger(request.expiresAtMs)||
    request.expiresAtMs<=request.createdAtMs||request.postedToRealWallet!==false||
    stateAt(request,now)!=="pending")return deny("REQUEST_NOT_PENDING");
 if(!hold||hold.status!=="reserved"||hold.tenantId!==request.tenantId||hold.referenceId!==request.id||
    hold.amountSatang!==request.amountSatang||hold.currency!=="THB"||hold.expiresAtMs!==request.expiresAtMs||
    hold.blockedUntilMs!==request.expiresAtMs+20*60000)return deny("AMOUNT_HOLD_MISMATCH");
 // This deliberately requires a distinct canonical bank confirmation contract.
 // Existing providerReceiptRecordsV1 explicitly have paymentVerified:false.
 // A future independent authorized adapter must establish these facts.
 if(!evidence||evidence.source!=="bank_authoritative"||evidence.paymentVerified!==true||
    evidence.scope!=="platform"||evidence.currency!=="THB"||
    evidence.receiverFingerprint!==request.receiverFingerprint||
    evidence.requestReferenceId!==request.id||
    !Number.isSafeInteger(evidence.occurredAtMs)||evidence.occurredAtMs<request.createdAtMs||
    evidence.occurredAtMs>=request.expiresAtMs||evidence.occurredAtMs>now)
  return deny("BANK_EVIDENCE_REQUIRED");
 if(evidence.amountSatang!==request.amountSatang)return deny("AMOUNT_MISMATCH");
 if([evidence.bankReferenceId,evidence.bankTransactionId].some(v=>v!==undefined&&typeof v!=="string"))
  return deny("BANK_REFERENCE_INVALID");
 let claims;
 try{claims=bankReferenceClaimIds({referenceId:evidence.bankReferenceId,transRef:evidence.bankTransactionId});}
 catch{return deny("BANK_REFERENCE_INVALID");}
 if(!claims.length)return deny("BANK_REFERENCE_REQUIRED");
 if(!Array.isArray(existingClaimIds)||typeof existingTopup!=="boolean"||typeof existingLedger!=="boolean")
  return deny("CLAIM_STATE_UNKNOWN");
 if(existingTopup||existingLedger||claims.some(id=>existingClaimIds.includes(id)))return deny("ALREADY_CLAIMED");
 const before=wallet?.currency==="THB"&&typeof wallet.balance==="number"?exactSatang(wallet.balance):null;
 if(before===null||exactSatang((before+request.amountSatang)/100)===null)return deny("WALLET_BALANCE_INVALID");
 return {eligible:true,reason:"PREFLIGHT_ONLY",claimIds:claims,requestId:request.id,tenantId:request.tenantId,
  amountSatang:request.amountSatang,balanceBeforeSatang:before,balanceAfterSatang:before+request.amountSatang,
  postedToRealWallet:false};
}
module.exports={preflight};
