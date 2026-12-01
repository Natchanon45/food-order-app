"use strict";
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const {runDraft}=require("./platform-promptpay-wallet-draft");
exports.platformPromptPayWalletDraft=onCall({region:"asia-southeast1",timeoutSeconds:20},async request=>{
 if(!request.auth?.uid)throw new HttpsError("unauthenticated","Authentication required");
 try{return {ok:true,...await runDraft(getFirestore(),request.auth,request.data)};}
 catch(e){
  const code=String(e.message||"");
  if(code==="DRAFT_ACCESS_DENIED")throw new HttpsError("permission-denied",code);
  if(["DRAFT_INVALID","TOPUP_AMOUNT_INVALID"].includes(code))throw new HttpsError("invalid-argument",code);
  if(["DRAFT_NOT_ELIGIBLE","DRAFT_CONFLICT","DRAFT_ALREADY_EXISTS","DRAFT_CANCEL_NOT_ALLOWED","DRAFT_FALLBACK_NOT_AVAILABLE"].includes(code))
   throw new HttpsError("failed-precondition",code);
  throw new HttpsError("internal","DRAFT_REQUEST_UNCONFIRMED");
 }
});
