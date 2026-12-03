"use strict";
// Compatibility endpoints for cached clients. No provider HTTP request,
// secret read, upload processing, quota debit, invoice or wallet mutation.
const {onCall,HttpsError}=require("./managed-email-callable");
const region="asia-southeast1";
const retired=()=>{throw new HttpsError("failed-precondition","LEGACY_SLIP_PAYMENT_RETIRED");};
const options={region,timeoutSeconds:20,memory:"256MiB",maxInstances:2};
exports.verifyDeliveryPaymentSlip=onCall({...options,invoker:"public"},retired);
exports.submitTenantRevenueSharePayment=onCall(options,retired);
exports.submitTenantLalamoveWalletTopup=onCall(options,retired);
exports.getPlatformSlipVerification=onCall(options,retired);
exports.updatePlatformSlipVerification=onCall(options,retired);
exports.testPlatformSlipVerification=onCall(options,retired);
exports.retired=retired;
