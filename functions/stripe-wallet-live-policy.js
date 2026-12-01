"use strict";
const {verifyWebhook,safeCheckoutURL}=require("./stripe-wallet-sandbox-policy");
const {UUID,TENANT,amountSatang}=require("./stripe-wallet-sandbox-ledger");
const ACCOUNT=/^acct_[A-Za-z0-9]{12,80}$/;
const SESSION=/^cs_live_[A-Za-z0-9]{8,240}$/;
const INTENT=/^pi_[A-Za-z0-9]{8,240}$/;
const PURPOSE="penguin_lalamove_wallet_live";
const liveKey=v=>/^sk_live_[A-Za-z0-9_]{8,240}$/.test(v||"");
const hookKey=v=>/^whsec_[A-Za-z0-9_]{8,240}$/.test(v||"");
function validSession(a,s){
 return a?.mode==="live"&&UUID.test(a.referenceId||"")&&TENANT.test(a.tenantId||"")&&
 Number.isSafeInteger(a.amountSatang)&&a.amountSatang>=1000&&a.amountSatang<=99999999&&
 SESSION.test(s?.id||"")&&s.livemode===true&&s.mode==="payment"&&s.currency==="thb"&&
 s.amount_total===a.amountSatang&&(!a.sessionId||a.sessionId===s.id)&&
 s.metadata?.tenantId===a.tenantId&&s.metadata?.referenceId===a.referenceId&&s.metadata?.purpose===PURPOSE&&
 Array.isArray(s.payment_method_types)&&s.payment_method_types.length===1&&s.payment_method_types[0]==="promptpay";
}
function verifiedPayment(a,s,i,account){
 return ACCOUNT.test(account||"")&&a.accountId===account&&validSession(a,s)&&
 s.status==="complete"&&s.payment_status==="paid"&&INTENT.test(i?.id||"")&&
 s.payment_intent===i.id&&i.livemode===true&&i.status==="succeeded"&&i.currency==="thb"&&
 i.amount===a.amountSatang&&i.amount_received===a.amountSatang&&
 !i.transfer_data&&!i.on_behalf_of&&i.metadata?.tenantId===a.tenantId&&
 i.metadata?.referenceId===a.referenceId&&i.metadata?.purpose===PURPOSE&&
 Array.isArray(i.payment_method_types)&&i.payment_method_types.length===1&&i.payment_method_types[0]==="promptpay";
}
function balanceMinor(value){
 if(typeof value!=="number"||!Number.isFinite(value)||value<0||
 !Number.isSafeInteger(Math.round(value*100))||Math.abs(value*100-Math.round(value*100))>0.000001)throw Error("LIVE_BALANCE_INVALID");
 return Math.round(value*100);
}
module.exports={ACCOUNT,SESSION,INTENT,PURPOSE,UUID,TENANT,amountSatang,liveKey,hookKey,validSession,verifiedPayment,balanceMinor,verifyWebhook,safeCheckoutURL};
