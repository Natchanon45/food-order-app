"use strict";
// Real Firestore transactions in the dedicated demo project only.
// No production function exports. Approval exercises native consent and
// pricing reads, but never changes actual tenant access or legacy billing.
const {randomUUID}=require("node:crypto");
const {FieldValue}=require("firebase-admin/firestore");
const {offers}=require("./m7-membership-acceptance")._privateForTests;
const preflight=require("./m7-native-adoption-preflight")._privateForTests;
const contract=require("./m7-native-adoption-contract");
const provenance=require("./m7-native-sales-provenance");
const receipts=require("./m7-delivery-receipt-evidence");
const {MAX_ROWS}=require("./m7-paid-delivery-audit");
const {bangkokDateKey}=require("./billing-anniversary");
const {readCentralReceiver}=require("./platform-receiver-schema");
const {receiverDigest}=require("./m7-native-collection-policy");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const check=(ok,c)=>{if(!ok)throw Error("M7_ADOPTION_FIXTURE_"+c);};
function guard(db,tenantId){
 check(process.env.FIRESTORE_EMULATOR_HOST==="127.0.0.1:8187"&&db.projectId==="demo-penguin-m7-journal"&&
 ID.test(tenantId||"")&&tenantId.startsWith("fixture-"),"ISOLATION");
}
function refs(db,tenantId){
 return {tenant:db.collection("tenants").doc(tenantId),consent:db.collection("m7MembershipConsent").doc(tenantId),
  adoption:db.collection("m7EmulatorNativeAdoptions").doc(tenantId)};
}
async function approve({db,tenantId,auth,requestId,note,confirmed,now=new Date()}){
 guard(db,tenantId);
 check(ID.test(auth?.uid||"")&&ID.test(requestId||"")&&confirmed===true&&typeof note==="string"&&note.trim().length>=20&&note.trim().length<=600,"REVIEW_INPUT");
 const r=refs(db,tenantId),adoptionId=randomUUID(),day=bangkokDateKey(now);
 return db.runTransaction(async tx=>{
  const [actor,tenant,head,request,existing,price,payee]=await Promise.all([
   tx.get(db.collection("users").doc(auth.uid)),tx.get(r.tenant),tx.get(r.consent),
   tx.get(r.consent.collection("requests").doc(requestId)),tx.get(r.adoption),
   tx.get(db.collection("platformSettings").doc("subscriptionPricing")),tx.get(db.collection("platformPrivateSettings").doc("receiptReceiver"))
  ]);
  const admin=actor.data(),t=tenant.data(),row=request.data();
  check(admin?.role==="super_admin"&&admin.active===true&&
   (admin.emailVerificationRequired!==true||auth.token?.email_verified===true),"REVIEWER");
  check(t?.fixture===true&&t.isSystemTenant!==true&&t.slug!=="platform-system"&&head.data()?.latestRequestId===requestId,"TENANT_SCOPE");
  if(existing.exists){
   const old=existing.data();
   check(old.synthetic===true&&old.record.requestId===requestId&&old.record.reviewerUid===auth.uid&&old.record.note===note.trim(),"REVIEW_CONFLICT");
   contract.read({record:old.record,request:row,tenantId,asOf:day});
   return {created:false,record:old.record,synthetic:true,sourceCertified:false,canIssueRealInvoice:false};
  }
  check(ID.test(t.ownerUid||""),"OWNER");
  const owner=(await tx.get(db.collection("users").doc(t.ownerUid))).data();
  const result=await preflight.readSnapshot(tx,db,tenantId,now);
  const offer=offers(tenantId,price.data(),day).find(o=>o.planCode===row?.planCode);
  const blockers=contract.eligibility({tenant:t,owner,request:row,offer,preflight:result,reviewerUid:auth.uid,now});
  check(blockers.length===0,"BLOCKED_"+blockers.join("_"));
  const record=contract.freeze({tenantId,request:row,offer,reviewerUid:auth.uid,note,effectiveOn:day,adoptionId,
   beneficiaryDigest:receiverDigest(readCentralReceiver(payee.data()))});
  const patch={status:"approved",reviewedBy:auth.uid,reviewNote:note.trim(),resultingAdoptionId:adoptionId,reviewedAt:FieldValue.serverTimestamp()};
  contract.read({record,request:{...row,...patch},tenantId,asOf:day});
  tx.create(r.adoption,{record,synthetic:true,createdAt:FieldValue.serverTimestamp()});
  tx.update(request.ref,patch);
  // No tenant/access mutation. No legacy engine opt-out in this fixture.
  return {created:true,record,synthetic:true,sourceCertified:false,canIssueRealInvoice:false};
 });
}
async function sourceInTransaction(tx,db,tenantId,now){
 guard(db,tenantId);
 const r=refs(db,tenantId),asOf=bangkokDateKey(now);
 const [tenant,a,head,orders,receiptRows]=await Promise.all([tx.get(r.tenant),tx.get(r.adoption),tx.get(r.consent),
  tx.get(r.tenant.collection("orders").limit(MAX_ROWS+1)),tx.get(r.tenant.collection(receipts.COLLECTION).limit(MAX_ROWS+1))]);
 const row=a.data(),t=tenant.data();
 check(t?.fixture===true&&row?.synthetic===true&&head.data()?.latestRequestId===row.record.requestId&&orders.size<=MAX_ROWS,"SOURCE_SCOPE");
 const request=(await tx.get(r.consent.collection("requests").doc(row.record.requestId))).data();
 const {anchor}=contract.read({record:row.record,request,tenantId,asOf});
 const rows=orders.docs.map(d=>({id:d.id,data:d.data()}));
 const evidence=receipts.summarize({tenantId,orders:rows,receipts:receiptRows.docs.map(d=>({id:d.id,data:d.data()}))});
 check(!evidence.historyTruncated&&evidence.recorded===evidence.matched,"RECEIPT_CORRECTION_REQUIRED");
 const sales=await provenance.collectRows(tx,db,{tenantId,anchor,asOf,rows});
 check(sales.dailyGoods!==null,"SALES_UNRESOLVED");
 return contract.candidateSource({record:row.record,request,tenantId,asOf,dailyGoods:sales.dailyGoods});
}
async function preview(db,tenantId,now){
 guard(db,tenantId);
 const {calculate}=require("./m7-billing-candidates");
 return db.runTransaction(async tx=>calculate(await sourceInTransaction(tx,db,tenantId,now)),{readOnly:true});
}
module.exports={approve,sourceInTransaction,preview};
