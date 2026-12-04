"use strict";
// Read-only Firebase adapter for LUKKAJA's unified history component.
// Existing evidence records do not constitute operational settlements.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const {history}=require("./m7-evidence-history")._privateForTests;
const SOURCE="firebase_m7_unified_payment_history";
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const STATUSES=["all","verified","pending","canceled","expired","failed","needs_review"];
const KINDS=["all","platform","delivery_daily"];
function selection(input={}){
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["tenantId","status","kind"].includes(k)))throw new HttpsError("invalid-argument","INVALID_HISTORY_FILTER");
 const {tenantId="",status="all",kind="all"}=input;
 if(typeof tenantId!=="string"||(tenantId&&!ID.test(tenantId))||!STATUSES.includes(status)||!KINDS.includes(kind))throw new HttpsError("invalid-argument","INVALID_HISTORY_FILTER");
 return {tenantId,status,kind};
}
function normalize(row){
 const status=row.status==="pending"?"checkout_ready":row.status==="rejected"?"failed":"needs_review";
 return {paymentId:row.tenantId+":"+row.sourceKind+":"+row.paymentId,tenantId:row.tenantId,tenantName:row.tenantName,
 invoiceKey:row.invoiceKey||row.paymentId,invoiceKind:row.invoiceKind==="platform"?"monthly":"delivery_daily",
 attemptNo:0,channel:row.channel||"unknown",status,legacyStatus:row.status,
 amountCents:row.amountCents,verifiedCents:row.status==="recorded"?null:0,convertedToCredit:false,
 createdAt:row.createdAt,updatedAt:row.updatedAt};
}
async function read(db,auth,input){
 if(!ID.test(auth?.uid||""))throw new HttpsError("unauthenticated","Sign-in required");
 const u=(await db.collection("users").doc(auth.uid).get()).data();
 if(u?.role!=="super_admin"||u.active!==true||u.emailVerificationRequired===true&&auth.token?.email_verified!==true)throw new HttpsError("permission-denied","Superadmin only");
 const f=selection(input),col=db.collection("tenants");
 const snap=f.tenantId?await col.doc(f.tenantId).get():await col.limit(31).get();
 const tenants=f.tenantId?(snap.exists?[snap]:[]):snap.docs;
 if(tenants.length>30)throw new HttpsError("resource-exhausted","SELECT_TENANT_FOR_HISTORY");
 const rows=[];let hasMore=false;
 for(const t of tenants){
  if(t.id==="platform-system"||t.data()?.isSystemTenant===true||t.data()?.slug==="platform-system")continue;
  const r=await history(db,t.id,{status:"all",kind:f.kind,start:"",end:""});
  hasMore ||= r.hasMore;
  for(const row of r.items){
   const p=normalize(row);
   if(f.status==="all"||p.status===f.status||f.status==="pending"&&p.status==="checkout_ready")rows.push(p);
  }
 }
 rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.paymentId.localeCompare(b.paymentId));
 return {source:SOURCE,currency:"THB",tenantId:f.tenantId,items:rows.slice(0,200),hasMore:hasMore||rows.length>200,readOnly:true,settlementSourceAvailable:false};
}
exports.getPlatformM7PaymentHistory=onCall({region:"asia-southeast1",timeoutSeconds:60,memory:"256MiB",cpu:"gcf_gen1",concurrency:1,maxInstances:3},r=>read(getFirestore(),r.auth,r.data));
exports._privateForTests={selection,normalize,read};
