import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync("functions/platform-settings.js","utf8");
const callback=readFileSync("functions/lalamove-webhook.js","utf8");
const page=readFileSync("react-app/src/pages/PlatformPage.jsx","utf8");
test("platform calls and inbound webhook use bounded CPU and instance settings",()=>{
 assert.match(source,/LALAMOVE_ADMIN_OPTIONS = .*cpu: "gcf_gen1", concurrency: 1, maxInstances: 2/);
 for(const name of ["get","update","test","register"]) {
  const suffix=name==="register"?"PlatformLalamoveWebhook":"PlatformLalamove";
  assert.ok(source.includes("exports."+name+suffix+" = onCall(LALAMOVE_ADMIN_OPTIONS,"));
 }
 assert.match(callback,/cpu: "gcf_gen1", concurrency: 1, maxInstances: 5/);
 assert.match(callback,/if \(!raw.trim\(\)\) return json\(res, 200/);
 assert.match(callback,/!validSignature\(payload, credentials.apiSecret\)/);
});
test("connection verifies TH cities and does not mark changed credentials verified",()=>{
 assert.match(source,/startsWith\("TH "\)/);
 assert.match(source,/LALAMOVE_VERIFICATION_STALE/);
 assert.match(source,/result.status === 401 \|\| result.status === 403/);
});
test("saved credentials need no additional write for Test Connection",()=>{
 assert.match(page,/lalamove.environment !== lalamoveSavedEnvironment.current/);
 assert.match(page,/lalamoveSavedEnvironment.current = item\?\.environment/);
});
