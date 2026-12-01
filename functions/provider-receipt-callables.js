"use strict";
// Read-only provider history. No device ingestion or payment transitions.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const {readProviderReceiptHistory}=require("./provider-receipt-history");
exports.getProviderReceiptHistory=onCall({region:"asia-southeast1",timeoutSeconds:20},async request=>{
 try{
  return await readProviderReceiptHistory(getFirestore(),request.auth,request.data);
 }catch(error){
  if(["unauthenticated","permission-denied","invalid-argument"].includes(error.code)){
   throw new HttpsError(error.code,"PROVIDER_RECEIPT_HISTORY_ACCESS");
  }
  throw new HttpsError("unavailable","PROVIDER_RECEIPT_HISTORY_UNAVAILABLE");
 }
});
