"use strict";
const {FieldValue}=require("firebase-admin/firestore");
const {HttpsError}=require("./managed-email-callable");
const BILL=/^B[0-9]{6}-(?:[0-9]{5,10}|L[0-9A-F]{12})$/;
function bangkokBillDate(now=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB-u-ca-gregory",{
 timeZone:"Asia/Bangkok",year:"2-digit",month:"2-digit",day:"2-digit"
 }).formatToParts(now).map(p=>[p.type,p.value]));
 return p.year+p.month+p.day;
}
function restaurantBillNumber(order={}){
 const n=String(order.billNo||"");
 return BILL.test(n)?n:String(order.id||"").trim().slice(0,12).toUpperCase();
}
// Retain existing YYMMDD Firestore counter document IDs to avoid restarting
// already issued Delivery numbers. All restaurant channels share this counter.
// Separate read from write so all transaction reads precede writes.
async function prepareRestaurantBillNumber(tx,tenantRef,now=new Date()){
 const date=bangkokBillDate(now);
 const ref=tenantRef.collection("orderBillCounters").doc(date);
 const snap=await tx.get(ref);
 const current=snap.exists?snap.data().lastNumber:0;
 if(!Number.isSafeInteger(current)||current<0||current>=4294967295)
  throw new HttpsError("failed-precondition","BILL_NUMBER_COUNTER_INVALID");
 const next=current+1;
 let committed=false;
 return {commit(){
  if(committed)throw Error("BILL_NUMBER_ALREADY_ALLOCATED");
  committed=true;
  tx.set(ref,{lastNumber:next,businessDate:date,updatedAt:FieldValue.serverTimestamp(),
   ...(snap.exists?{}:{createdAt:FieldValue.serverTimestamp()})},{merge:true});
  return "B"+date+"-"+String(next).padStart(5,"0");
 }};
}
module.exports={bangkokBillDate,restaurantBillNumber,prepareRestaurantBillNumber};
