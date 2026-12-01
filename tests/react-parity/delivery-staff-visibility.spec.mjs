import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {deliveryStaffVisible} from "../../react-app/src/data/deliveryStaffVisibility.js";
import {cashierOrderAlertEligible} from "../../react-app/src/components/orderAlertEligibility.js";
import {deliveryKitchenAdmitted} from "../../react-app/src/data/deliveryKitchenGate.js";
import {isExpiredSalesOrder} from "../../react-app/src/data/salesCancellationReport.mjs";
const base={orderType:"delivery",deliveryProvider:"lalamove",status:"pending",paymentMethod:"promptpay",paymentStatus:"pending_verification",paymentQrMode:"confirmed_order_5m",paymentQrSlipFallbackStatus:"not_required",paymentQrStartedAtUTC:"2026-12-01T02:01:14Z",paymentQrExpiresAtUTC:"2026-12-01T02:06:14Z",billNo:"B261201-00001"};
test("unpaid QR draft is hidden before and after expiry; expiry remains reportable",()=>{
 assert.equal(deliveryStaffVisible(base),false);
 assert.equal(cashierOrderAlertEligible(base,"cashier"),false);
 assert.equal(deliveryKitchenAdmitted(base),false);
 assert.equal(isExpiredSalesOrder(base,Date.parse("2026-12-01T02:07:00Z")),true);
});
test("same bill appears in cashier after original slip, but not kitchen until approved",()=>{
 const slip={...base,paymentSlipPath:"tenants/demo/payment-slips/order/slip.png",paymentQrSlipFallbackStatus:"submitted",paymentReviewRequired:true,slipCheckStatus:"manual_review"};
 assert.equal(deliveryStaffVisible(slip),true);
 assert.equal(cashierOrderAlertEligible(slip,"cashier"),true);
 assert.equal(deliveryKitchenAdmitted(slip),false);
 assert.equal(deliveryStaffVisible({...slip,paymentStatus:"paid"}),true);
 assert.equal(deliveryKitchenAdmitted({...slip,paymentStatus:"paid"}),true);
});
test("admitted BankAlert observation is visible without marking paid; unauthorized marker fails closed",()=>{
 const release={status:"admitted_unverified",bankConfirmed:false,paymentVerified:false,canDispatchRider:false};
 assert.equal(deliveryStaffVisible({...base,companionKitchenRelease:release}),true);
 assert.equal(deliveryStaffVisible({...base,companionKitchenRelease:{status:"admitted_unverified"}}),false);
});
test("COD and other order types unaffected; unpaid Stripe not visible",()=>{
 assert.equal(deliveryStaffVisible({orderType:"delivery",paymentMethod:"cod",paymentStatus:"unpaid"}),true);
 assert.equal(deliveryStaffVisible({orderType:"table",paymentStatus:"unpaid"}),true);
 assert.equal(deliveryStaffVisible({...base,paymentMethod:"stripe_connect"}),false);
 assert.equal(deliveryStaffVisible({...base,paymentMethod:"stripe_connect",paymentStatus:"paid"}),true);
});
test("actual cashier queue and notifications use source parity gate; QR resource allocation is bounded",()=>{
 assert.match(readFileSync("react-app/src/pages/CashierPage.jsx","utf8"),/if \(!deliveryStaffVisible\(order\)\) return false;/);
 assert.match(readFileSync("functions/payment-companion-qr.js","utf8"),/cpu:"gcf_gen1",concurrency:1,maxInstances:2/);
});

test("self-delivery receives kitchen and cashier visibility only with valid admission",()=>{
 const self={...base,deliveryProvider:"self"};
 assert.equal(deliveryStaffVisible(self),false);
 const admitted={...self,companionKitchenRelease:{status:"admitted_unverified",bankConfirmed:false,paymentVerified:false,canDispatchRider:false}};
 assert.equal(deliveryStaffVisible(admitted),true);
 assert.equal(deliveryKitchenAdmitted(admitted),true);
 assert.equal(deliveryKitchenAdmitted({...admitted,deliveryProvider:"unknown"}),false);
 assert.equal(deliveryKitchenAdmitted({...admitted,companionKitchenRelease:{...admitted.companionKitchenRelease,canDispatchRider:true}}),false);
});
