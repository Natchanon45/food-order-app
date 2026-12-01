#!/usr/bin/env node
// Only local demo Auth/Firestore. Test uses inert display text, not payable QR.
import {readFileSync,writeFileSync,existsSync,unlinkSync} from "node:fs";
import {resolve} from "node:path";
import {spawnSync} from "node:child_process";
const root=resolve(import.meta.dirname,".."),project="demo-penguin-hybrid";
const configPath=resolve(root,".pos-display-local-emulator.json");
if(existsSync(configPath)||process.env.PENGUIN_STAGING_PROJECT_ID||
 process.env.FIREBASE_PROJECT_ID||process.env.VITE_FIREBASE_STAGE==="staging")
 throw Error("POS_DISPLAY_DEMO_ONLY");
const config=JSON.parse(readFileSync(resolve(root,"firebase.hybrid-emulator.json"),"utf8"));
config.emulators.firestore={host:"127.0.0.1",port:8189};
const java="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home";
const env={...process.env,GCLOUD_PROJECT:project,FUNCTIONS_EMULATOR:"true",
 VITE_USE_FIREBASE_EMULATORS:"true",VITE_HYBRID_DEMO_PAYMENT_E2E:"true",
 VITE_DEMO_FIRESTORE_EMULATOR_PORT:"8189",JAVA_HOME:java,PATH:java+"/bin:"+String(process.env.PATH||"")};
for(const key of Object.keys(env))if(key.startsWith("VITE_STAGING_FIREBASE_"))delete env[key];
try{
 writeFileSync(configPath,JSON.stringify(config,null,2),{flag:"wx",mode:0o600});
 const result=spawnSync("firebase",["emulators:exec","--project",project,"--config",configPath,
  "--only","auth,firestore","node --test tests/firebase-emulator/pos-customer-display-read-browser.spec.mjs"],
  {cwd:root,env,encoding:"utf8",timeout:180000,maxBuffer:20*1024*1024});
 process.stdout.write(String(result.stdout||""));
 process.stderr.write(String(result.stderr||""));
 if(result.status!==0){process.exitCode=result.status||1;}
}finally{if(existsSync(configPath))unlinkSync(configPath);}
