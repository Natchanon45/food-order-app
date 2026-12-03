"use strict";
// Superadmin-only, read-only preflight. Claims prove uniqueness reservations,
// not independent bank settlement. No evidence identifiers leave the server.
const {onCall,HttpsError}=require("./managed-email-callable");
const {getFirestore}=require("firebase-admin/firestore");
const {bankReferenceClaimIds}=require("./finance-slip-claims");
const ID=/^[A-Za-z0-9_-]{3,160}$/;
const SHA=/^[a-f0-9]{64}$/;
const LIMIT=100, CLAIM_LIMIT=1200;
const channels=Object.freeze({
 revenue_share:"revenueSharePayments",wallet_topup:"lalamoveWalletTopups",
 hybrid:"hybridBillingPaymentAttempts",merchant_delivery:"deliverySlipChecks"
});
const count=()=>({records:0,recorded:0,withFileClaim:0,missingFileClaim:0,missingBankClaim:0,
 conflictingClaim:0,withoutBankReference:0,invalidEvidence:0,stripeWallet:0});
function aliases(channel,row){
 if(channel==="hybrid")return [row.verification?.referenceId,row.verification?.transRef];
 if(channel==="merchant_delivery")return [row.referenceId,row.transRef];
 return [row.slip2GoReferenceId,row.slip2GoTransRef];
}
function recorded(channel,row){
 return channel==="hybrid"?row.status==="paid":channel==="merchant_delivery"?row.status==="matched":row.status==="approved";
}
function bankIds(channel,row){
 const [referenceId,transRef]=aliases(channel,row);
 if([referenceId,transRef].some(x=>x!=null&&typeof x!=="string"))throw Error("M7_AUDIT_INVALID_ALIAS");
 return bankReferenceClaimIds({referenceId,transRef});
}
function fileHash(channel,row){
 const hash=row.slipSha256??row.slip?.sha256;
 if(hash==null||hash==="")return null;
 if(typeof hash!=="string"||!SHA.test(hash))throw Error("M7_AUDIT_INVALID_FILE");
 return hash;
}
const key=(channel,id)=>JSON.stringify([channel,id]);
function analyze({tenantId,rows,ownedClaims,globalClaims,pg,notices,stripeTest,truncated}){
 const counts=Object.fromEntries(Object.keys(channels).map(k=>[k,count()]));
 const files=new Map(),owners=new Map(),expected=new Map();
 let malformedClaims=0,orphanClaims=0,duplicateAliasRows=0;
 for(const claim of ownedClaims){
  if(claim.data.tenantId!==tenantId||!Object.hasOwn(channels,claim.data.channel)||
   !/^(file|bank)_[a-f0-9]{64}$/.test(claim.id)||typeof claim.data.recordId!=="string"){malformedClaims++;continue;}
  const k=key(claim.data.channel,claim.data.recordId);
  if(claim.id.startsWith("file_")){const ids=files.get(k)||[];ids.push(claim.id);files.set(k,ids);}
  const all=owners.get(k)||[];all.push(claim.id);owners.set(k,all);
 }
 for(const {channel,id,data:row} of rows){
  const c=counts[channel],k=key(channel,id);c.records++;
  if(recorded(channel,row))c.recorded++;
  if(row.tenantId!=null&&row.tenantId!==tenantId){c.invalidEvidence++;continue;}
  // Stripe wallet topup has a distinct provider intent namespace. Do not
  // interpret its lack of slip as a missing file claim or M7 invoice cash.
  if(channel==="wallet_topup"&&row.verificationProvider==="stripe"){
   c.stripeWallet++;continue;
  }
  try{
   const ids=bankIds(channel,row),sha=fileHash(channel,row),ownFiles=files.get(k)||[];
   if(!ids.length)c.withoutBankReference++;
   if(ownFiles.length===1&&(!sha||ownFiles[0]==="file_"+sha))c.withFileClaim++;
   else c.missingFileClaim++;
   let conflict=false,missing=false;
   for(const claimId of [...ids,...(sha?["file_"+sha]:[])]){
    const claim=globalClaims.get(claimId);
    if(claim&&!(claim.tenantId===tenantId&&claim.channel===channel&&claim.recordId===id))conflict=true;
    if(!claim&&claimId.startsWith("bank_"))missing=true;
    const previous=expected.get(claimId);
    if(previous&&previous!==k){duplicateAliasRows++;conflict=true;}
    expected.set(claimId,k);
   }
   if(missing)c.missingBankClaim++;
   if(conflict)c.conflictingClaim++;
  }catch{c.invalidEvidence++;}
 }
 const known=new Set(rows.map(r=>key(r.channel,r.id)));
 for(const [k,ids] of owners)if(!known.has(k))orphanClaims+=ids.length;
 return {ok:true,tenantId,mode:"historical_claim_audit_read_only",channels:counts,
  historyTruncated:truncated,ownedClaims:ownedClaims.length,malformedClaims,orphanClaims,duplicateAliasRows,
  pgConnect:{merchantCashierReconciliations:pg,merchantNotices:notices,platformBankEvidenceAvailable:false},
  stripeTestReservations:stripeTest,bankSettlementVerified:false,sourceCertified:false,
  canIssueRealInvoice:false,canApplyServiceCredit:false,canReleaseTenant:false,writesPerformed:false};
}
async function inspect({db,auth,data}){
 if(!ID.test(auth?.uid||""))throw new HttpsError("unauthenticated","Sign-in required");
 if(!data||Object.keys(data).length!==1||!ID.test(data.tenantId||"")||data.tenantId==="platform-system")
  throw new HttpsError("invalid-argument","Invalid tenant selector");
 const tenantId=data.tenantId;
 return db.runTransaction(async tx=>{
  const actor=(await tx.get(db.collection("users").doc(auth.uid))).data();
  if(actor?.active!==true||actor.role!=="super_admin"||
   (actor.emailVerificationRequired===true&&auth.token?.email_verified!==true))
   throw new HttpsError("permission-denied","Superadmin required");
  const root=db.collection("tenants").doc(tenantId),t=(await tx.get(root)).data();
  if(!t||t.isSystemTenant===true||t.slug==="platform-system")throw new HttpsError("not-found","Tenant unavailable");
  const registry=db.collection("financeSlipClaims");
  const pairing=db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(tenantId);
  const sets=Object.entries(channels);
  const snapshots=await Promise.all([
   ...sets.map(([,name])=>tx.get(root.collection(name).limit(LIMIT+1))),
   tx.get(registry.where("tenantId","==",tenantId).limit(CLAIM_LIMIT+1)),
   tx.get(root.collection("cashierPgConnectReconciliations").limit(LIMIT+1)),
   tx.get(pairing.collection("notices").limit(LIMIT+1)),
   tx.get(root.collection("m7StripeTestReservations").limit(LIMIT+1))
  ]);
  const rows=sets.flatMap(([channel],i)=>snapshots[i].docs.slice(0,LIMIT).map(d=>({channel,id:d.id,data:d.data()})));
  const ownedClaims=snapshots[4].docs.slice(0,CLAIM_LIMIT).map(d=>({id:d.id,data:d.data()}));
  const ids=new Set();
  for(const r of rows)try{
   for(const id of bankIds(r.channel,r.data))ids.add(id);
   const sha=fileHash(r.channel,r.data);if(sha)ids.add("file_"+sha);
  }catch{}
  const refs=[...ids].map(id=>registry.doc(id));
  const globalClaims=new Map();
  for(let i=0;i<refs.length;i+=100){
   const snaps=await tx.getAll(...refs.slice(i,i+100));
   for(const s of snaps)if(s.exists)globalClaims.set(s.id,s.data());
  }
  return analyze({tenantId,rows,ownedClaims,globalClaims,
   pg:Math.min(LIMIT,snapshots[5].size),notices:Math.min(LIMIT,snapshots[6].size),
   stripeTest:Math.min(LIMIT,snapshots[7].size),
   truncated:snapshots.some((s,i)=>s.size>(i===4?CLAIM_LIMIT:LIMIT))});
 },{readOnly:true});
}
exports.getPlatformM7PaymentHistoryAudit=onCall({region:"asia-southeast1",timeoutSeconds:60,memory:"256MiB",maxInstances:2},r=>inspect({db:getFirestore(),auth:r.auth,data:r.data}));
exports._privateForTests={inspect,analyze,channels,LIMIT};
