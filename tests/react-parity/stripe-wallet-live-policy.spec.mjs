import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const p=require("../../functions/stripe-wallet-live-policy");
const history=require("../../functions/wallet-unified-history-policy");
const account="acct_TEST123456789012",referenceId="12345678-abcd-abcd-abcd-123456789012",tenantId="test-shop";
const metadata={referenceId,tenantId,purpose:p.PURPOSE};
const a={mode:"live",accountId:account,referenceId,tenantId,amountSatang:10000,sessionId:"cs_live_FAKE1234567890"};
const s={id:a.sessionId,livemode:true,mode:"payment",currency:"thb",amount_total:10000,metadata,payment_method_types:["promptpay"],status:"complete",payment_status:"paid",payment_intent:"pi_FAKE1234567890"};
const i={id:s.payment_intent,livemode:true,status:"succeeded",currency:"thb",amount:10000,amount_received:10000,metadata,payment_method_types:["promptpay"]};
test("live proof fails closed for test keys, test sessions, different tenant, unpaid and wrong amount",()=>{
 assert.equal(p.liveKey("sk_test_FAKE1234567890"),false);
 assert.equal(p.liveKey("sk_live_FAKE1234567890"),true);
 assert.equal(p.verifiedPayment(a,s,i,account),true);
 for(const patch of [{livemode:false},{id:"cs_test_FAKE1234567890"},{payment_status:"unpaid"},{amount_total:9999},{metadata:{...metadata,tenantId:"another"}}])
  assert.equal(p.verifiedPayment(a,{...s,...patch},i,account),false);
 for(const patch of [{livemode:false},{amount_received:9999},{status:"processing"},{transfer_data:{destination:"acct_other"}},{payment_method_types:["card"]}])
  assert.equal(p.verifiedPayment(a,s,{...i,...patch},account),false);
 assert.equal(p.verifiedPayment({...a,mode:"test"},s,i,account),false);
 assert.equal(p.verifiedPayment(a,s,i,"acct_OTHER1234567890"),false);
 assert.equal(p.balanceMinor(34720.01),3472001);
 assert.throws(()=>p.balanceMinor(1.001));
});
test("canonical wallet history uses only real ledger-backed Stripe receipts",()=>{
 const row={id:referenceId,status:"approved",amount:100,paymentChannel:"stripe_promptpay",verificationProvider:"stripe",verificationStatus:"matched",walletTransactionId:"stripe-"+referenceId};
 const ledger={id:row.walletTransactionId,type:"topup",direction:"credit",reference:"TOPUP:"+referenceId,amount:100};
 assert.equal(history.makeHistory([row],[ledger],tenantId)[0].provider,"stripe_promptpay");
 assert.equal(history.makeHistory([row],[ledger],tenantId)[0].postedToRealWallet,true);
 assert.equal(history.makeHistory([row],[],tenantId)[0].status,"under_review");
 assert.equal(history.classifyChannel({...row,verificationProvider:"sandbox"}),"unknown");
});
