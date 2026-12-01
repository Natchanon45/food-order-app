import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");

test("Android notification UAT has registered notification listener, upload job and boot receiver",()=>{
 const base="tools/payment-companion-android/app/src/main/";
 const manifest=read(base+"AndroidManifest.xml");
 // notification_uat: all three must be present
 assert.match(manifest,/BIND_NOTIFICATION_LISTENER_SERVICE/);
 assert.match(manifest,/QUERY_ALL_PACKAGES/);
 assert.match(manifest,/RECEIVE_BOOT_COMPLETED/);
 assert.match(manifest,/PendingUploadJob/);
 assert.match(manifest,/BootRetryReceiver/);
 const client=read(base+"java/com/lukkaja/companion/CompanionClient.java");
 // sendWebhook must NOT be permanently disabled
 assert.doesNotMatch(client,/NOTIFICATION_INGEST_DISABLED/);
 // route pairing_only restriction must be gone
 assert.doesNotMatch(client,/else throw new IllegalArgumentException\("PAIRING_ONLY"\)/);
 // webhook default must point at the notification ingest endpoint
 assert.match(client,/platform\/connect\/device\/notifications/);
});

test("platform setup operates in notification_uat mode with notices subcollection",()=>{
 const s=read("functions/platform-connect-pairing.js");
 // notification_uat mode: notificationEnabled must be true
 assert.match(s,/notificationEnabled:true,paymentRoutingEnabled:false,paymentVerified:false/);
 // notices subcollection is now used; orders/invoices/wallets still forbidden
 assert.doesNotMatch(s,/collection\("(?:orders|invoices|wallets)"\)/);
 assert.match(s,/collection\("notices"\)/);
 // new ingest endpoint must be exported
 assert.match(s,/platformConnectDeviceNotifications/);
 assert.match(s,/role!==\"super_admin\"/);
 assert.match(s,/rows.length>=3/);
 assert.match(s,/row.expiresMs>now/);
 const ui=read("react-app/src/components/PlatformCompanionPairing.jsx");
 assert.match(ui,/getPlatformConnectPairing/);assert.match(ui,/createPlatformConnectPairing/);
 assert.doesNotMatch(ui,/localStorage|sessionStorage/);
});

test("paired device displays source configuration with functional receive toggle",()=>{
 const base="tools/payment-companion-android/app/src/main/java/com/lukkaja/companion/";
 const activity=read(base+"MainActivity.java");
 assert.match(activity,/visible\(sourceCard,paired\)/);
 assert.match(activity,/visible\(consentCard,paired\)/);
 assert.match(activity,/settings\.chooseSource\(mode,bank,custom\)/);
 // notification_uat: checkbox controlled by CompanionUiVisibility, not hardcoded false
 assert.match(activity,/CompanionUiVisibility\.receiveToggleAvailable/);
 assert.doesNotMatch(activity,/enableCheckbox\.setEnabled\(false\)/);
 // openAccessButton controlled by CompanionUiVisibility, not hardcoded hidden
 assert.match(activity,/CompanionUiVisibility\.notificationPermissionButton/);
 assert.doesNotMatch(activity,/visible\(openAccessButton,false\)/);
 // diagnosticsCard shown when paired, not hardcoded hidden
 assert.match(activity,/visible\(diagnosticsCard,paired\)/);
 assert.doesNotMatch(activity,/visible\(diagnosticsCard,false\)/);
 // SecureSettings.enabled() reads prefs, not hardcoded false
 assert.doesNotMatch(read(base+"SecureSettings.java"),/boolean enabled\(\) \{ return false; \}/);
 assert.match(read(base+"SecureSettings.java"),/enabled/);
});

test("explicit synthetic test endpoint exists and does not authorize payment",()=>{
 const server=read("functions/platform-connect-pairing.js");
 assert.match(server,/exports.platformConnectDeviceTest=onRequest/);
 assert.match(server,/Object.keys\(req.body\).length===2&&hello/);
 assert.match(server,/req.body\?\.message===\"hello world\"/);
 assert.match(server,/testReceived:true,duplicate:true/);
 // test endpoint must not grant payment or financial capabilities
 assert.doesNotMatch(server,/paymentVerified:true/);
 assert.doesNotMatch(server,/paymentRoutingEnabled:true/);
 assert.match(read("firebase.json"),/platformConnectDeviceTest/);
});

test("shared receiver binding is revision-bound, masked and does not authorize ingest",()=>{
 const source=read("functions/platform-connect-receiver-policy.js");
 assert.match(source,/account\.slice\(-4\)/);
 assert.match(source,/link\?\.revision===current\.revision/);
 assert.match(source,/notificationEnabled:false,paymentVerified:false/);
 const api=read("functions/platform-connect-pairing.js");
 assert.match(api,/data\.version!==current\.version/);
 assert.match(api,/confirmPlatformConnectReceiver=onCall/);
 assert.match(api,/mergeFields:\["receiverBinding"\]/);
});
