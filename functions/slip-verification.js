"use strict";
// Retired provider: do not send receipt images to any external verifier.
// Existing historical result fields remain readable by their original policy.
async function inspectSlip() {
  return {provider:"retired",status:"config_required",reason:"legacy_slip_payment_retired",
    amountMatched:false,receiverValidated:false,fallbackAllowed:false};
}
module.exports={inspectSlip};
