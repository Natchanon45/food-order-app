#!/usr/bin/env node
// Package the canonical read-only Callable alone. No unrelated Stripe secret
// parameters or functions are in the source manifest. Keep the default
// codebase identity so a later coordinated full release owns the same function.
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,copyFileSync,symlinkSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {spawnSync} from "node:child_process";
const root=resolve(import.meta.dirname,"..");
const project="chat-45754", name="getProviderReceiptHistory";
const args=process.argv.slice(2).join(" ");
if(args!=="--project "+project+" --deploy-read-only-history"&&
   args!=="--project "+project+" --validate-package"){
 console.error("EXPLICIT_PENGUIN_SCOPED_RELEASE_ACK_REQUIRED");process.exit(2);
}
const config=JSON.parse(readFileSync(join(root,".firebaserc"),"utf8"));
if(config.projects?.default!==project||!config.targets?.[project]?.hosting?.foodapp?.includes("penguin-food"))
 throw Error("PENGUIN_PROJECT_OR_HOSTING_TARGET_MISMATCH");
const src=join(root,"functions");
const tmp=mkdtempSync(join(src,".provider-history-release-"));
try{
 const dest=join(tmp,"source");mkdirSync(dest);
 for(const file of ["provider-receipt-callables.js","provider-receipt-history.js","managed-email-callable.js"])
  copyFileSync(join(src,file),join(dest,file));
 const dependencies=Object.fromEntries(["firebase-admin","firebase-functions"].map(name=>[name,
  JSON.parse(readFileSync(join(src,"node_modules",name,"package.json"),"utf8")).version]));
 const pkg={name:"penguin-provider-history-release",private:true,main:"index.js",engines:{node:"22"},dependencies};
 writeFileSync(join(dest,"package.json"),JSON.stringify(pkg,null,2));
 writeFileSync(join(dest,"index.js"),'require("firebase-admin/app").initializeApp();\nmodule.exports = require("./provider-receipt-callables");\n');
 // Local discovery only. Node modules are explicitly excluded from upload.
 symlinkSync(join(src,"node_modules"),join(dest,"node_modules"),"dir");
 const localConfig=join(tmp,"firebase.json");
 writeFileSync(localConfig,JSON.stringify({functions:{source:"source",codebase:"default",
  ignore:["node_modules",".git","firebase-debug.log","firebase-debug.*.log"]}},null,2));
 const check=spawnSync(process.execPath,["-e",
  'const e=require("./index.js"); if(Object.keys(e).join(",")!=="getProviderReceiptHistory"||!e.getProviderReceiptHistory.__endpoint)process.exit(1); console.log("SCOPED_EXPORT_VALIDATED:getProviderReceiptHistory")'],
  {cwd:dest,stdio:"inherit",timeout:15000});
 if(check.status!==0)throw Error("SCOPED_EXPORT_VALIDATION_FAILED");
 console.log("SCOPED_DEPENDENCIES:"+JSON.stringify(dependencies));
 if(args.endsWith("--deploy-read-only-history")){
  const run=spawnSync("firebase",["deploy","--config",localConfig,"--project",project,
   "--only","functions:"+name,"--non-interactive"],
   {cwd:tmp,stdio:"inherit",timeout:900000});
  process.exitCode=run.status??1;
 }
}finally{rmSync(tmp,{recursive:true,force:true});}
