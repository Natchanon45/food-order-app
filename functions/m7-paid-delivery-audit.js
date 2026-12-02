"use strict";
// Private Admin read adapter. Mutable legacy orders are NOT a certified
// accounting journal. A bounded full scan detects paid rows with no paidAt,
// unlike a paidAt-only query. Never expose order ids or customer data.
const {createHash}=require("node:crypto");
const {paidDeliverySale}=require("./hybrid-billing-orders");
const {validDateKey}=require("./billing-anniversary");
const MAX_ROWS=5000;
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function auditRows({tenantId,anchor,asOf,rows}){
 if(!/^[A-Za-z0-9_-]{3,160}$/.test(tenantId||"")||validDateKey(anchor)>validDateKey(asOf)||
  !Array.isArray(rows)||rows.length>MAX_ROWS)throw Error("M7_SALES_SCOPE_OR_SCAN_LIMIT");
 const seen=new Set(),daily=new Map(),proof=[];
 let blockers=0,eligible=0,excludedBefore=0,excludedFuture=0;
 for(const row of rows){
  if(!row||typeof row.id!=="string"||!row.id||seen.has(row.id))throw Error("M7_SALES_ROW_SCOPE");
  seen.add(row.id);
  const o=row.data;
  if(!o||typeof o!=="object"){blockers++;continue;}
  if(String(o.orderType||"").toLowerCase()!=="delivery")continue;
  if(o.tenantId!==undefined&&o.tenantId!==tenantId){blockers++;continue;}
  try{
   const sale=paidDeliverySale(o);
   if(!sale)continue;
   if(sale.date<anchor){excludedBefore++;continue;}
   if(sale.date>asOf){excludedFuture++;continue;}
   const cents=Math.round(sale.amount*100);
   const sum=(daily.get(sale.date)||0)+cents;
   if(!Number.isSafeInteger(sum)||sum<0)throw Error("M7_SALES_OVERFLOW");
   daily.set(sale.date,sum);proof.push([row.id,sale.date,cents]);eligible++;
  }catch{blockers++;}
 }
 const dailyGoods=[...daily].sort(([a],[b])=>a.localeCompare(b)).map(([date,goodsCents])=>({date,goodsCents}));
 const closedProof=proof.filter(v=>v[1]<asOf).sort((a,b)=>a[0].localeCompare(b[0]));
 return {tenantId,anchor,asOf,rowsRead:rows.length,eligible,excludedBefore,excludedFuture,blockers,
  dailyGoods:blockers?null:dailyGoods,closedSourceDigest:blockers?null:hash([tenantId,anchor,asOf,closedProof]),
  readOnly:true,sourceCertified:false,canIssueRealInvoice:false};
}
async function readPaidDeliveryAudit({db,tenantId,anchor,asOf}){
 if(!/^[A-Za-z0-9_-]{3,160}$/.test(tenantId||"")||validDateKey(anchor)>validDateKey(asOf))
  throw Error("M7_SALES_SCOPE");
 return db.runTransaction(async tx=>{
  const ref=db.collection("tenants").doc(tenantId);
  const tenant=await tx.get(ref);
  if(!tenant.exists)throw Error("M7_SALES_TENANT_MISSING");
  const snap=await tx.get(ref.collection("orders").limit(MAX_ROWS+1));
  return auditRows({tenantId,anchor,asOf,rows:snap.docs.map(d=>({id:d.id,data:d.data()}))});
 },{readOnly:true});
}
module.exports={auditRows,readPaidDeliveryAudit,MAX_ROWS};
