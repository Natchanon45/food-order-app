"use strict";
// Storage layout for the native Firebase M7 journal. Private repository;
// currently connected ONLY to the guarded emulator workflow. This module
// does not authorize issuing, paying, crediting, or releasing a tenant.
const {createHash}=require("node:crypto");
const {FieldValue}=require("firebase-admin/firestore");
const VERSION="m7-normalized-journal-v1";
const LIMITS=Object.freeze({invoices:180,events:1000});
const check=(ok,code)=>{if(!ok)throw Error("M7_JOURNAL_"+code);};
function canonical(v){
 if(v===null||typeof v==="string"||typeof v==="boolean")return JSON.stringify(v);
 if(typeof v==="number"&&Number.isFinite(v))return JSON.stringify(v);
 if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";
 if(v&&typeof v==="object"&&Object.getPrototypeOf(v)===Object.prototype)
  return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";
 throw Error("M7_JOURNAL_UNSUPPORTED_VALUE");
}
const digest=v=>createHash("sha256").update(canonical(v)).digest("hex");
const ordered=state=>({...state,invoices:[...state.invoices].sort((a,b)=>a.candidateKey.localeCompare(b.candidateKey))});
const eventId=seq=>String(seq).padStart(12,"0");
const SHA=/^[a-f0-9]{64}$/;
const empty=(tenantId,stateVersion)=>({version:stateVersion,tenantId,synthetic:true,invoices:[],events:[],sequence:0,balanceCents:0});
function immutable(i){
 return {tenantId:i.tenantId,candidateKey:i.candidateKey,immutableDigest:i.immutableDigest,
  beneficiaryDigest:i.beneficiaryDigest,draft:i.draft,kind:i.kind,cycleStart:i.cycleStart,grossCents:i.grossCents};
}
async function load(tx,root,tenantId,stateVersion){
 const [head,invoiceDocs,eventDocs]=await Promise.all([
  tx.get(root),tx.get(root.collection("invoices").limit(LIMITS.invoices+1)),
  tx.get(root.collection("creditEvents").limit(LIMITS.events+1))
 ]);
 check(invoiceDocs.size<=LIMITS.invoices&&eventDocs.size<=LIMITS.events,"READ_BOUND_EXCEEDED");
 if(!head.exists){
  check(invoiceDocs.empty&&eventDocs.empty,"ORPHAN_RECORDS");
  return {state:empty(tenantId,stateVersion),head:null};
 }
 const h=head.data();
 check(h.version===VERSION&&h.tenantId===tenantId&&h.stateVersion===stateVersion&&h.synthetic===true&&
  Number.isSafeInteger(h.revision)&&h.revision>0&&SHA.test(h.stateDigest||"")&&SHA.test(h.auditDigest||"")&&
  h.invoiceCount===invoiceDocs.size&&h.eventCount===eventDocs.size,"HEAD_INVALID");
 const invoices=invoiceDocs.docs.map(doc=>{
  const i=doc.data();check(doc.id===i.candidateKey&&i.tenantId===tenantId&&SHA.test(i.candidateKey||""),"INVOICE_SCOPE");
  return i;
 });
 const events=eventDocs.docs.sort((a,b)=>a.id.localeCompare(b.id)).map((doc,index)=>{
  const {sequence,event,eventDigest}=doc.data();
  check(sequence===index+1&&doc.id===eventId(sequence)&&eventDigest===digest(event),"EVENT_INTEGRITY");return event;
 });
 const state=ordered({version:stateVersion,tenantId,synthetic:true,invoices,events,sequence:events.length,balanceCents:h.balanceCents});
 check(digest(state)===h.stateDigest,"STATE_DIGEST_MISMATCH");
 const audit=(await tx.get(root.collection("revisions").doc(eventId(h.revision)))).data();
 check(audit?.revision===h.revision&&audit.tenantId===tenantId&&audit.afterDigest===h.stateDigest&&
  audit.auditDigest===h.auditDigest,"REVISION_MISSING");
 const {auditDigest,createdAt,...payload}=audit;
 check(digest(payload)===auditDigest,"REVISION_DIGEST_MISMATCH");
 return {state,head:h};
}
function persist(tx,root,loaded,next){
 const before=ordered(loaded.state),after=ordered(next);
 check(before.tenantId===after.tenantId&&before.version===after.version&&after.synthetic===true,"STATE_SCOPE");
 const beforeDigest=digest(before),afterDigest=digest(after);
 if(beforeDigest===afterDigest)return false;
 check(after.invoices.length<=LIMITS.invoices&&after.events.length<=LIMITS.events,"WRITE_BOUND_EXCEEDED");
 check(after.events.length>=before.events.length&&before.events.every((e,i)=>digest(e)===digest(after.events[i])),"EVENT_REWRITE");
 const old=new Map(before.invoices.map(i=>[i.candidateKey,i]));
 const changed=[];
 for(const i of after.invoices){
  const prior=old.get(i.candidateKey);
  const ref=root.collection("invoices").doc(i.candidateKey);
  check(SHA.test(i.candidateKey||"")&&i.tenantId===after.tenantId,"INVOICE_SCOPE");
  if(prior){
   check(digest(immutable(prior))===digest(immutable(i)),"IMMUTABLE_INVOICE_CHANGED");
   old.delete(i.candidateKey);
   if(digest(prior)===digest(i))continue;
   tx.set(ref,i);
  }else tx.create(ref,i);
  changed.push({key:i.candidateKey,before:prior?digest(prior):null,after:digest(i)});
 }
 check(old.size===0,"INVOICE_REMOVED");
 for(let j=before.events.length;j<after.events.length;j++){
  const event=after.events[j],sequence=j+1;
  tx.create(root.collection("creditEvents").doc(eventId(sequence)),{sequence,event,eventDigest:digest(event)});
 }
 const revision=(loaded.head?.revision||0)+1;
 check(Number.isSafeInteger(revision),"REVISION_OVERFLOW");
 const payload={tenantId:after.tenantId,revision,beforeDigest,afterDigest,
  previousAuditDigest:loaded.head?.auditDigest||null,changed,
  previousEventCount:before.events.length,eventCount:after.events.length,
  previousBalanceCents:before.balanceCents,balanceCents:after.balanceCents,synthetic:true};
 const auditDigest=digest(payload);
 tx.create(root.collection("revisions").doc(eventId(revision)),{...payload,auditDigest,createdAt:FieldValue.serverTimestamp()});
 tx.set(root,{version:VERSION,tenantId:after.tenantId,stateVersion:after.version,synthetic:true,revision,
  invoiceCount:after.invoices.length,eventCount:after.events.length,balanceCents:after.balanceCents,stateDigest:afterDigest,auditDigest});
 return true;
}
module.exports={load,persist,digest,VERSION,LIMITS};
