import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {join,extname,relative} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../",import.meta.url));
const read=name=>readFileSync(join(root,name),"utf8");
const suffixes=new Set([".js",".jsx",".ts",".tsx",".mjs",".cjs",".java",".kt",".xml",".css"]);
function* sources(dir){
 for(const entry of readdirSync(dir,{withFileTypes:true})){
  if(entry.name.startsWith(".")||["node_modules","build","test","tests","__tests__"].includes(entry.name))continue;
  const name=join(dir,entry.name);
  if(entry.isDirectory())yield* sources(name);
  else if(entry.isFile()&&suffixes.has(extname(name)))yield name;
 }
}
test("PENGUIN production runtime contains no literal LUKKAJA service URL",()=>{
 const forbidden=/https?:\/\/(?:[a-z0-9-]+\.)*(?:lukkaja\.com|lukkhaja\.com|lukkaja\.web\.app)(?=[:/\s"'<>?#]|$)/i;
 const found=[];
 for(const dir of ["react-app/src","functions","tools/payment-companion-android/app/src/main"])
  for(const name of sources(join(root,dir)))
   if(forbidden.test(readFileSync(name,"utf8")))found.push(relative(root,name));
 assert.deepEqual(found,[]);
});
test("PG Connect pairing QR and Android destination target PENGUIN",()=>{
 const ui=read("react-app/src/components/PlatformCompanionPairing.jsx");
 const client=read("tools/payment-companion-android/app/src/main/java/com/lukkaja/companion/CompanionClient.java");
 const firebase=read("react-app/src/firebase/client.js");
 assert.match(firebase,/authDomain:\s*"penguin-food\.web\.app"/);
 assert.match(firebase,/projectId:\s*"chat-45754"/);
 assert.match(ui,/encodeURIComponent\("https:\/\/penguin-food\.web\.app"\)/);
 assert.match(client,/"https:\/\/penguin-food\.web\.app"\.equals\(address\)/);
});
