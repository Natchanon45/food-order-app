import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const source=readFileSync("react-app/src/components/AndroidAppDownload.jsx","utf8");
const validator=source.slice(source.indexOf("const APPS="),source.indexOf("export function useAndroidDownload")).replace("export function","function");
const valid=new Function(validator+";return validAndroidManifest;")();
for(const kind of ["connect","notify"])test(kind+" manifest matches published APK and rejects invalid paths",()=>{
 const m=JSON.parse(readFileSync("public/downloads/pg-"+kind+".json","utf8"));
 assert.equal(valid(kind,m),true);
 const bytes=readFileSync("public"+m.path);
 assert.equal(bytes.length,m.sizeBytes);
 assert.equal(createHash("sha256").update(bytes).digest("hex"),m.sha256);
 for(const patch of [{path:"https://other.example/app.apk"},{path:"/downloads/../bad.apk"},{buildCode:m.buildCode+1},{sha256:"bad"},{sizeBytes:0}])assert.equal(valid(kind,{...m,...patch}),false);
});
test("admin retains source card order and embedded downloads, superadmin unchanged",()=>{
 const admin=readFileSync("react-app/src/pages/AdminPage.jsx","utf8");
 assert.doesNotMatch(admin,/storeAndroidDownloadsGroup|AndroidAppDownloads/);
 assert.match(admin,/<PaymentCompanionPairingCard/);
 assert.match(admin,/<LKShopPairingPanel/);
 const platform=readFileSync("react-app/src/pages/PlatformPage.jsx","utf8");
 assert.match(platform,/<AndroidAppDownloads\s*\/>/);
 assert.match(readFileSync("react-app/src/components/LKShopPairingPanel.jsx","utf8"),/<AndroidAppDownload kind="notify"\/>/);
 assert.match(readFileSync("react-app/src/components/PaymentCompanionPairingCard.jsx","utf8"),/<AndroidAppDownload kind="connect"\/>/);
 assert.match(source,/cache:"no-store"/);
 assert.match(source,/download=\{apk.path.split/);
});
