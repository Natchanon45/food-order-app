import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
test("Hosting baseline prevents framing and MIME sniffing without blocking POS capabilities",async()=>{
 const config=JSON.parse(await readFile("firebase.json","utf8"));
 const rules=config.hosting.headers;
 const h=Object.fromEntries(rules.find(x=>x.source==="**").headers.map(x=>[x.key,x.value]));
 assert.equal(h["X-Content-Type-Options"],"nosniff");
 assert.equal(h["X-Frame-Options"],"SAMEORIGIN");
 assert.equal(h["Referrer-Policy"],"strict-origin-when-cross-origin");
 assert.equal(h["Content-Security-Policy"],"frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
 for(const feature of ["camera","geolocation","fullscreen","payment"])assert.ok(h["Permissions-Policy"].includes(feature+"=(self)"));
 for(const feature of ["microphone","usb"])assert.ok(h["Permissions-Policy"].includes(feature+"=()"));
 for(const r of rules)for(const v of r.headers)if(v.key==="Permissions-Policy")assert.equal(v.value,h["Permissions-Policy"]);
 for(const source of ["/","/admin","/cashier/**","/react/**","/firebase-messaging-sw.js"])assert.ok(rules.find(r=>r.source===source).headers.some(x=>x.key==="Cache-Control"&&x.value.includes("no-store")));
});
