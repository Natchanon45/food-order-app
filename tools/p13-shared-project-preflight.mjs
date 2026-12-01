#!/usr/bin/env node
// Shared cloud UAT explicitly authorized for the existing PENGUIN project.
// Read-only inventory; never a deployment, signed UAT, or payment acceptance.
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {spawnSync} from "node:child_process";
const root=resolve(import.meta.dirname,"..");
const project="chat-45754", site="penguin-food";
const appId="1:1046915702525:web:869e1a0d1407375610e894";
const config=JSON.parse(readFileSync(resolve(root,".firebaserc"),"utf8"));
const report={audit:"P1.3_SHARED_PROJECT_UAT",project,site,sharedResources:true,
 status:"blocked",cloudInventoryRead:false,readOnly:true,deployApproved:false,
 signedUatPerformed:false,realPaymentVerified:false,blockers:[]};
function finish(code){console.log(JSON.stringify(report,null,2));process.exitCode=code;}
if(process.argv.slice(2).join(" ")!=="--project "+project+" --ack-shared-resources"){
 report.blockers.push("EXPLICIT_SHARED_PROJECT_ACK_REQUIRED");finish(2);
}else if(config.projects?.default!==project||
 !(config.targets?.[project]?.hosting?.foodapp||[]).includes(site)){
 report.blockers.push("PENGUIN_PROJECT_OR_HOSTING_TARGET_MISMATCH");finish(2);
}else if(process.env.VITE_FIREBASE_STAGE==="staging"||
 process.env.VITE_USE_FIREBASE_EMULATORS==="true"||
 process.env.VITE_HYBRID_DEMO_PAYMENT_E2E==="true"){
 report.blockers.push("SHARED_UAT_STAGE_OR_EMULATOR_FLAGS_CONFLICT");finish(2);
}else{
 function list(command){
  const run=spawnSync("firebase",[command,"--project",project,"--json","--non-interactive"],
    {cwd:root,encoding:"utf8",timeout:30000,maxBuffer:8*1024*1024});
  if(run.status!==0)throw Error("READ_ONLY_CLOUD_INVENTORY_FAILED:"+command);
  const value=JSON.parse(run.stdout);
  if(value.status!=="success")throw Error("READ_ONLY_CLOUD_INVENTORY_FAILED:"+command);
  return value.result;
 }
 try{
  const apps=list("apps:list");
  const sites=list("hosting:sites:list");
  const databases=list("firestore:databases:list");
  const functions=list("functions:list");
  const indexes=list("firestore:indexes");
  report.cloudInventoryRead=true;
  report.webAppRegistered=apps.some(a=>a.platform==="WEB"&&a.appId===appId);
  report.hostingSiteRegistered=(sites.sites||sites).some(s=>s.name==="projects/"+project+"/sites/"+site);
  report.firestoreDefaultExists=(databases.databases||databases).some(d=>d.name==="projects/"+project+"/databases/(default)");
  const active=id=>functions.some(f=>f.id===id&&f.region==="asia-southeast1"&&f.state==="ACTIVE");
  report.pairingFunctionsActive=["platformConnectDeviceStatus","platformConnectDeviceTest","platformConnectDeviceUnpair"].every(active);
  report.providerReceiptHistoryActive=active("getProviderReceiptHistory");
  const wanted=JSON.parse(readFileSync(resolve(root,"firestore.indexes.json"),"utf8")).indexes
   .find(i=>i.collectionGroup==="providerReceiptRecordsV1");
  report.providerReceiptIndexPresent=Boolean(wanted&&(indexes.indexes||[]).some(i=>
   i.collectionGroup===wanted.collectionGroup&&i.queryScope===wanted.queryScope&&
   JSON.stringify(i.fields.filter(f=>f.fieldPath!=="__name__"))===JSON.stringify(wanted.fields)));
  if(!report.webAppRegistered||!report.hostingSiteRegistered||!report.firestoreDefaultExists)
   report.blockers.push("CLOUD_RESOURCE_IDENTITY_MISMATCH");
  if(!report.pairingFunctionsActive)report.blockers.push("PAIRING_FUNCTIONS_NOT_ACTIVE");
  report.status=report.blockers.length?"blocked":"shared_cloud_inventory_ready";
  report.pendingAcceptance=["SCOPED_TEST_TENANT_AND_QA_IDENTITIES","SIGNED_CLOUD_UAT","AUTHORIZED_PROVIDER_AND_REAL_RECEIPT"];
  if(!report.providerReceiptHistoryActive)report.pendingAcceptance.push("READ_ONLY_PROVIDER_HISTORY_NOT_DEPLOYED");
  if(!report.providerReceiptIndexPresent)report.pendingAcceptance.push("PROVIDER_RECEIPT_QUERY_INDEX_NOT_DEPLOYED");
  else{
   // Firebase CLI index inventory describes configuration, not build state.
   // Check state separately; absence of evidence must not imply READY.
   const stateRun=spawnSync("gcloud",["firestore","indexes","composite","list",
    "--project="+project,"--database=(default)","--format=json"],{cwd:root,encoding:"utf8",timeout:30000,maxBuffer:8*1024*1024});
   report.providerReceiptIndexState="UNKNOWN";
   if(stateRun.status===0){
    try{
     const exact=JSON.parse(stateRun.stdout).find(i=>i.name?.includes("/collectionGroups/"+wanted.collectionGroup+"/")&&
      i.queryScope===wanted.queryScope&&JSON.stringify(i.fields.filter(f=>f.fieldPath!=="__name__"))===JSON.stringify(wanted.fields));
     report.providerReceiptIndexState=exact?.state||"UNKNOWN";
    }catch{}
   }
   if(report.providerReceiptIndexState!=="READY")report.pendingAcceptance.push("PROVIDER_RECEIPT_QUERY_INDEX_NOT_READY");
  }
  finish(report.blockers.length?2:0);
 }catch(error){report.blockers.push(String(error.message).startsWith("READ_ONLY_CLOUD_INVENTORY_FAILED:")?error.message:"CLOUD_INVENTORY_RESPONSE_INVALID");finish(2);}
}
