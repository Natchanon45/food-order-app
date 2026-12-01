import test,{after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {initializeApp,deleteApp} from "firebase/app";
import {getAuth,connectAuthEmulator,createUserWithEmailAndPassword} from "firebase/auth";
import {getFunctions,connectFunctionsEmulator,httpsCallable} from "firebase/functions";

const projectId="demo-penguin-hybrid";
const local=/^127\.0\.0\.1:\d{1,5}$/;
for(const name of ["FIRESTORE_EMULATOR_HOST","FIREBASE_AUTH_EMULATOR_HOST","FIREBASE_FUNCTIONS_EMULATOR_HOST"])
 if(!local.test(process.env[name]||""))throw Error("LOCAL_DEMO_EMULATORS_REQUIRED");
if(process.env.GCLOUD_PROJECT!==projectId)throw Error("LOCAL_DEMO_PROJECT_REQUIRED");
const require=createRequire(new URL("../../functions/package.json",import.meta.url));
const {initializeApp:initializeAdmin,deleteApp:deleteAdmin}=require("firebase-admin/app");
const {getFirestore}=require("firebase-admin/firestore");
const {recordProviderReceipt}=require("./provider-receipt-contract.js");
const admin=initializeAdmin({projectId}),db=getFirestore(admin),apps=[];
after(async()=>{await Promise.all(apps.map(deleteApp));await db.terminate();await deleteAdmin(admin);});
async function client(role,tenantId){
 const nonce=randomUUID();
 const app=initializeApp({projectId,apiKey:"demo-key",authDomain:projectId+".firebaseapp.com",appId:"1:123:web:"+nonce},"transport-"+nonce);
 apps.push(app);
 const auth=getAuth(app);
 connectAuthEmulator(auth,"http://"+process.env.FIREBASE_AUTH_EMULATOR_HOST,{disableWarnings:true});
 const fn=getFunctions(app,"asia-southeast1");
 const [,port]=process.env.FIREBASE_FUNCTIONS_EMULATOR_HOST.split(":");
 connectFunctionsEmulator(fn,"127.0.0.1",Number(port));
 if(role){
  const {user}=await createUserWithEmailAndPassword(auth,nonce+"@example.test","EmulatorOnly123!");
  await db.collection("users").doc(user.uid).set({role,active:true,tenantId});
 }
 return httpsCallable(fn,"getProviderReceiptHistory");
}
test("real local Auth SDK and Callable transport return only scoped synthetic provider receipts",async()=>{
 const tenantA="demo-"+randomUUID(),tenantB="demo-"+randomUUID();
 for(const id of [tenantA,tenantB])await db.collection("tenants").doc(id).set({active:true});
 const now=Date.now();
 const event={transactionId:randomUUID(),currency:"THB",amountMinor:9900,occurredAt:new Date(now).toISOString()};
 const central={provider:"example",connectionId:randomUUID(),scope:"platform",tenantId:""};
 const merchantA={...central,connectionId:randomUUID(),scope:"tenant",tenantId:tenantA};
 const merchantB={...merchantA,connectionId:randomUUID(),tenantId:tenantB};
 const [root,a,b]=await Promise.all([central,merchantA,merchantB].map(binding=>recordProviderReceipt(db,binding,event,now)));
 const owner=await client("owner",tenantA),other=await client("admin",tenantB),superadmin=await client("super_admin",""),anonymous=await client();
 const mine=(await owner({scope:"tenant"})).data;
 assert.deepEqual(mine.items.map(x=>x.id),[a.id]);
 assert.equal(mine.items[0].amountMinor,9900);assert.equal(mine.items[0].paymentVerified,false);
 assert.deepEqual((await other({scope:"tenant"})).data.items.map(x=>x.id),[b.id]);
 assert.ok((await superadmin({scope:"platform"})).data.items.some(x=>x.id===root.id));
 await assert.rejects(anonymous({scope:"tenant"}),{code:"functions/unauthenticated"});
 await assert.rejects(owner({scope:"platform"}),{code:"functions/permission-denied"});
});
