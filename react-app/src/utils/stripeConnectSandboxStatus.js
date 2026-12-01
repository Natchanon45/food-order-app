// Account readiness is not merchant opt-in or live payment approval.
export function validStripeSandboxStatus(data){
 if(data?.source!=="tenant_stripe_connect_accounts"||data.flow!=="direct_charges"||
    data.merchantOwnsFunds!==true||data.platformCollectsDeliveryProceeds!==false||
    data.environment!=="sandbox"||data.livePaymentsEnabled!==false||
    typeof data.paymentEnabled!=="boolean"||
    !["not_connected","pending_verification","rejected","ready_for_sandbox"].includes(data.accountStatus))return false;
 if(data.paymentEnabled===true)return data.accountStatus==="ready_for_sandbox"&&
    data.chargesEnabled===true&&data.payoutsEnabled===true&&data.promptpayStatus==="active"&&
    data.sc3SandboxCheckoutReady===true&&data.sc4ConnectedWebhookReady===true;
 return data.accountStatus!=="ready_for_sandbox";
}
