"use strict";
// Native Firebase readiness check. No LUKKAJA database dependency, no money
// writer, no certification or access mutation. All inputs read server-side.
const {createHash}=require("node:crypto");
const {readCentralReceiver}=require("./platform-receiver-schema");
const receiverPolicy=require("./platform-connect-receiver-policy");
const {offers}=require("./m7-membership-acceptance")._privateForTests;
const {bangkokDateKey}=require("./billing-anniversary");
const {auditRows,MAX_ROWS}=require("./m7-paid-delivery-audit");
const provenance=require("./m7-native-sales-provenance");
const contract=require("./m7-native-adoption-contract");
const receipts=require("./m7-delivery-receipt-evidence");
const {getFirestore}=require("firebase-admin/firestore");
const {onCall,HttpsError}=require("./managed-email-callable");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
function payeeSnapshot(collection,receiverSnap,pairing,now){
 const r=readCentralReceiver(receiverSnap?.data());
 const method=collection?.configured===true&&["bank_transfer","stripe"].includes(collection.selectedMethod)?collection.selectedMethod:"legacy";
 const binding=receiverPolicy.view(receiverPolicy.receiver(receiverSnap,"platform"),pairing?.receiverBinding);
 const devices=Array.isArray(pairing?.devices)?pairing.devices:[];
 const connected=devices.filter(x=>x?.enabled===true&&Number.isSafeInteger(x.connectedMs)&&Number.isSafeInteger(x.expiresMs)&&x.expiresMs>now).length;
 // Payee digest is bound to the existing canonical receiving account, not
 // Slip2Go credentials or a new account configuration. No account leaves API.
 const beneficiaryDigest=r?digest(["penguin-m7-beneficiary-v1",r.revision,r.accountType,r.accountNumber,r.accountName,r.promptPayType,r.promptPayId]):null;
 return {method,receiverConfigured:!!r,promptPayReady:r?.promptPayReady===true,
  accountConfirmed:binding.confirmed===true,connectedDevices:connected,
  bankCollectionReady:method==="bank_transfer"&&!!r?.promptPayReady&&binding.confirmed===true&&connected>0,
  beneficiaryDigest,bankSettlementVerified:false};
}
function evaluate({tenantId,tenant,owner,request,pricing,collection,receiverSnap,pairing,legacy,orderRows,now}){
 const day=bangkokDateKey(now);
 const p=payeeSnapshot(collection,receiverSnap,pairing,now.getTime());
 const checks={tenantActive:tenant?.active===true&&tenant.onboardingRequired!==true,
  ownerActive:!!tenant?.ownerUid&&owner?.active===true&&owner.role==="owner"&&owner.tenantId===tenantId,
  pendingConsent:request?.status==="pending"&&request.tenantId===tenantId&&request.ownerUid===tenant.ownerUid,
  currentOffer:false,legacyObligationReviewRequired:legacy.some(s=>s.size>0),
  separateHold:tenant.active!==true||tenant.revenueShareSuspended===true||tenant.hybridBillingSuspended===true||
    ["suspended","expired","past_due","cancelled"].includes(String(tenant.subscriptionStatus||"").toLowerCase())||
    !!String(tenant.suspensionReason||"").trim()};
 let current=[];
 try{current=offers(tenantId,pricing,day);}catch{}
 checks.currentOffer=checks.pendingConsent&&current.some(o=>o.planCode===request.planCode&&o.offerDigest===request.offerDigest);
 let sales=null;
 if(orderRows.length<=MAX_ROWS){
  // No approved effective date exists yet. Scan today as hypothetical start;
  // historic paid records may block validation but are never charged.
  const a=auditRows({tenantId,anchor:day,asOf:day,rows:orderRows});
  sales={rowsRead:a.rowsRead,invalidPaidRows:a.blockers,excludedBefore:a.excludedBefore,excludedFuture:a.excludedFuture};
 }
 return {ok:true,tenantId,mode:"native_adoption_preflight",hypotheticalEffectiveOn:day,
  checks,pricingAvailable:current.length===2,receiver:{method:p.method,configured:p.receiverConfigured,
    promptPayReady:p.promptPayReady,accountConfirmed:p.accountConfirmed,connectedDevices:p.connectedDevices,
    bankCollectionReady:p.bankCollectionReady},sales,historyTruncated:sales===null,
  sourceCertified:false,activationReady:false,canIssueRealInvoice:false,canApplyServiceCredit:false,canReleaseTenant:false,writesPerformed:false};
}
async function readSnapshot(tx,db,tenantId,now,reviewerUid){
 const root=db.collection("tenants").doc(tenantId),priv=db.collection("platformPrivateSettings");
 const consent=db.collection("m7MembershipConsent").doc(tenantId);
 const [shop,c,pricing,collection,receiverSnap,pairing,...legacy]=await Promise.all([
  tx.get(root),tx.get(consent),tx.get(db.collection("platformSettings").doc("subscriptionPricing")),
  tx.get(priv.doc("paymentCollection")),tx.get(priv.doc("receiptReceiver")),tx.get(priv.doc("connectPairingUatV1")),
  ...["hybridBillingInvoices","hybridBillingPaymentAttempts","revenueSharePayments"].map(name=>tx.get(root.collection(name).limit(1)))
 ]);
 const tenant=shop.data();
 if(!tenant||tenant.isSystemTenant===true||tenant.slug==="platform-system")throw new HttpsError("not-found","Tenant unavailable");
 const ownerId=ID.test(tenant.ownerUid||"")?tenant.ownerUid:null;
 const requestId=ID.test(c.data()?.latestRequestId||"")?c.data().latestRequestId:null;
 const [owner,request,orders,receiptRows]=await Promise.all([
  ownerId?tx.get(db.collection("users").doc(ownerId)):null,
  requestId?tx.get(consent.collection("requests").doc(requestId)):null,
  tx.get(root.collection("orders").limit(MAX_ROWS+1)),
  tx.get(root.collection(receipts.COLLECTION).limit(MAX_ROWS+1))
 ]);
 const orderRows=orders.docs.map(d=>({id:d.id,data:d.data()}));
 const result=evaluate({tenantId,tenant,owner:owner?.data(),request:request?.data(),pricing:pricing.data(),
  collection:collection.data(),receiverSnap,pairing:pairing.data(),legacy,
  orderRows,now});
 const day=bangkokDateKey(now);
 result.salesProvenance=orderRows.length<=MAX_ROWS?await provenance.inspectRows(tx,db,{tenantId,anchor:day,asOf:day,rows:orderRows}):null;
 result.receiptEvidence=orderRows.length<=MAX_ROWS?receipts.summarize({tenantId,orders:orderRows,
  receipts:receiptRows.docs.map(d=>({id:d.id,data:d.data()})),limit:MAX_ROWS}):null;
 let offer=null;
 try{offer=offers(tenantId,pricing.data(),day).find(o=>o.planCode===request?.data()?.planCode);}catch{}
 // Same native contract rules as the isolated adoption rehearsal. The
 // operational gate remains explicitly closed even if the shop passes.
 result.approvalPrerequisites={
  blockers:contract.eligibility({tenant,owner:owner?.data(),request:request?.data(),offer,preflight:result,reviewerUid,now}),
  operationalActivationEnabled:false,realApprovalAllowed:false
 };

 return result;
}
async function inspect({db,auth,data,now=new Date()}){
 if(!ID.test(auth?.uid||""))throw new HttpsError("unauthenticated","Sign-in required");
 if(!data||Object.keys(data).length!==1||!ID.test(data.tenantId||"")||data.tenantId==="platform-system")throw new HttpsError("invalid-argument","Invalid tenant");
 return db.runTransaction(async tx=>{
  const actor=(await tx.get(db.collection("users").doc(auth.uid))).data();
  if(actor?.active!==true||actor.role!=="super_admin"||
   actor.emailVerificationRequired===true&&auth.token?.email_verified!==true)throw new HttpsError("permission-denied","Superadmin required");
  return readSnapshot(tx,db,data.tenantId,now,auth.uid);
 },{readOnly:true});
}
exports.getPlatformM7NativeAdoptionPreflight=onCall({region:"asia-southeast1",timeoutSeconds:60,memory:"512MiB",maxInstances:2},r=>inspect({db:getFirestore(),auth:r.auth,data:r.data}));
exports._privateForTests={payeeSnapshot,evaluate,inspect,readSnapshot};
