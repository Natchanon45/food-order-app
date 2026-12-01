import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {validStripeSandboxStatus as valid} from "../../react-app/src/utils/stripeConnectSandboxStatus.js";
const ready={source:"tenant_stripe_connect_accounts",flow:"direct_charges",merchantOwnsFunds:true,platformCollectsDeliveryProceeds:false,environment:"sandbox",livePaymentsEnabled:false,paymentEnabled:true,accountStatus:"ready_for_sandbox",chargesEnabled:true,payoutsEnabled:true,promptpayStatus:"active",sc3SandboxCheckoutReady:true,sc4ConnectedWebhookReady:true};
test("successful sync accepts ready Sandbox instead of reporting false error",()=>{
 assert.equal(valid(ready),true);
 assert.equal(valid({...ready,paymentEnabled:false,accountStatus:"pending_verification"}),true);
 for(const bad of [{livePaymentsEnabled:true},{environment:"live"},{sc4ConnectedWebhookReady:false},{paymentEnabled:"true"},{accountStatus:"pending_verification"},{promptpayStatus:"pending"},{platformCollectsDeliveryProceeds:true}])assert.equal(valid({...ready,...bad}),false);
});
test("status, sync and capability request share the same validation",()=>{
 const source=readFileSync("react-app/src/components/StripeConnectDeliveryCard.jsx","utf8");
 assert.match(source,/validStripeSandboxStatus\(data\)/);
 assert.match(source,/validStripeSandboxStatus\(verified\)/);
 assert.match(source,/validStripeSandboxStatus\(requested\)/);
 assert.match(source,/setResult\(\{status:"ready",data:verified\}\)/);
 assert.doesNotMatch(source,/verified\?\.paymentEnabled!==false/);
 assert.match(source,/!merchantEnabled\?"ยังไม่เปิดรับชำระที่ร้าน"/);
});
