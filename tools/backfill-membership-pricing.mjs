// Admin-only metadata backfill. No access, billing mode, invoice or payment writes.
// Default is dry run; production requires explicit --apply.
import {createRequire} from "node:module";
const require=createRequire(new URL("../functions/package.json",import.meta.url));
const {initializeApp,deleteApp}=require("firebase-admin/app");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {PRICING_DOC,pricingSnapshot}=require("./subscription-pricing-core");
const {offers}=require("./m7-membership-acceptance")._privateForTests;
const {bangkokDateKey,tenantAnchorDate}=require("./billing-anniversary");
const apply=process.argv.includes("--apply");
if(process.env.FIRESTORE_EMULATOR_HOST||process.argv.some((v,i)=>i>1&&v!=="--apply"))throw Error("Explicit production metadata backfill only");
const app=initializeApp({projectId:"chat-45754"}),db=getFirestore(app);
try{
 const now=new Date(),day=bangkokDateKey(now);
 const result=await db.runTransaction(async tx=>{
  const [master,tenants]=await Promise.all([tx.get(db.collection(PRICING_DOC.collection).doc(PRICING_DOC.id)),tx.get(db.collection("tenants").limit(31))]);
  if(!master.exists||tenants.size>30)throw Error("MASTER_OR_TENANT_BOUND");
  const raw=master.data();
  const price=offers("membership-backfill",raw,day)[0].price;
  const snapshot=pricingSnapshot({...raw,deliveryThreshold:price.deliveryThreshold,deliveryThresholdVersions:[]});
  if(snapshot.monthly.payable!==price.monthlyPrice||snapshot.annual.payable!==price.annualPrice)throw Error("PRICE_MISMATCH");
  const rows=tenants.docs.filter(t=>t.id!=="platform-system"&&t.data().slug!=="platform-system"&&t.data().isSystemTenant!==true);
  const updates=[];
  for(const t of rows){
   const d=t.data();
   if(!["monthly","yearly"].includes(d.planCode)||!tenantAnchorDate(d))throw Error("TENANT_PLAN_OR_DATE_MISSING");
   if(d.subscriptionPricingSnapshot==null)updates.push(t);
   else if(d.subscriptionPricingSnapshot.currency!=="THB"||!Number.isFinite(d.subscriptionPricingSnapshot.monthly?.payable)||!Number.isFinite(d.subscriptionPricingSnapshot.annual?.payable))throw Error("EXISTING_SNAPSHOT_INVALID");
  }
  if(apply)for(const t of updates)tx.update(t.ref,{
   subscriptionPricingSnapshot:snapshot,subscriptionPricingSnapshotSource:"platform_master_backfill",
   subscriptionPricingSnapshotConfiguredAt:FieldValue.serverTimestamp()
  });
  return {mode:apply?"applied":"dry_run",tenants:rows.length,missingSnapshots:updates.length,updated:apply?updates.length:0,
   monthly:price.monthlyPrice,annual:price.annualPrice,threshold:price.deliveryThreshold,share:price.deliveryShareRate};
 });
 console.log(JSON.stringify(result));
}finally{await deleteApp(app);}
