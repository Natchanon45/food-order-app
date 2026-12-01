import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const P=require("../../functions/stripe-connect-delivery-account")._test;
const tenantId="tenant-test-123",key="sk_test_syntheticfixture";
const env={GCLOUD_PROJECT:"chat-45754",PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID:tenantId};
const account={object:"v2.core.account",id:"acct_test123456789",livemode:false,dashboard:"full",
 identity:{country:"TH"},defaults:{responsibilities:{fees_collector:"stripe",losses_collector:"stripe"}},
 applied_configurations:["merchant"],configuration:{merchant:{capabilities:{card_payments:{status:"active"},promptpay_payments:{status:"active"},stripe_balance:{payouts:{status:"active"}}}}}};
function fixture(role="owner",tid=tenantId){
 let stored;let reads=0;
 const doc={get:async()=>({data:()=>stored})};
 const tenant={get:async()=>({data:()=>({active:true,businessType:"both",ownerEmail:"owner@example.test"})}),collection:()=>({doc:()=>({get:async()=>({data:()=>({shopName:"Synthetic shop"})})})})};
 const db={collection(name){if(name==="users")return {doc:()=>({get:async()=>({data:()=>({active:true,role,tenantId:tid})})})};if(name==="tenants")return {doc:()=>tenant};assert.equal(name,"stripeConnectDeliveryAccounts");return {doc(v){assert.equal(v,tid);reads++;return doc;}};},
 runTransaction:fn=>fn({get:ref=>ref.get(),set(_ref,value,options){stored=options?.merge?{...stored,...value}:value;}})};
 const calls=[];
 const provider=async(path,opts)=>{calls.push({path,opts});if(path==="/v1/account_links")return {object:"account_link",url:"https://connect.stripe.com/setup/synthetic",expires_at:Math.floor(Date.now()/1000)+600};return account;};
 const run=data=>P.handle({auth:{uid:"owner-fixture",token:{email_verified:true}},data},{db,key,provider,env});
 return {run,calls,get row(){return stored},get reads(){return reads}};
}
test("SC2 only accepts Stripe test mode and correct Accounts v2 configuration",()=>{
 assert.equal(P.configured(env),true);assert.equal(P.configured({...env,GCLOUD_PROJECT:"demo-other"}),false);
 assert.equal(P.testKey("sk_live_syntheticfixture"),false);
 const row=P.validateAccount(account);
 assert.equal(row.chargesEnabled,true);assert.equal(row.promptpayStatus,"active");
 assert.equal(P.state(row,true).paymentEnabled,false);
 assert.equal(P.state(row,true).livePaymentsEnabled,false);
 assert.equal(P.state(row,true).accountStatus,"pending_verification");
 for(const patch of [{livemode:true},{identity:{country:"US"}},{dashboard:"express"},{applied_configurations:[]}])assert.throws(()=>P.validateAccount({...account,...patch}));
 assert.throws(()=>P.validateAccount(account,"acct_other1234567"));
});
test("Stripe links restricted to provider-hosted onboarding",()=>{
 const future=Math.floor(Date.now()/1000)+60;
 assert.equal(P.hostedLink({object:"account_link",expires_at:future,url:"https://connect.stripe.com/setup/a"}),"https://connect.stripe.com/setup/a");
 for(const url of ["http://connect.stripe.com/setup/a","https://connect.stripe.com.evil.test/setup/a","https://connect.stripe.com/setup/a?redirect=evil","https://evil.test/setup/a"])
 assert.throws(()=>P.hostedLink({object:"account_link",expires_at:future,url}));
});
test("owner must opt in, repeated onboarding keeps same connected account, sync never enables payment",async()=>{
 const f=fixture();
 assert.equal((await f.run({action:"status"})).accountStatus,"not_connected");
 assert.equal(f.calls.length,0);
 await assert.rejects(f.run({action:"onboarding",entityType:"individual"}),/CONSENT/);
 const first=await f.run({action:"onboarding",entityType:"individual",acknowledgeSandbox:true});
 assert.equal(first.onboardingUrl,"https://connect.stripe.com/setup/synthetic");
 assert.equal(f.row.accountId,account.id);
 await f.run({action:"onboarding",entityType:"individual",acknowledgeSandbox:true});
 assert.equal(f.calls.filter(c=>c.path==="/v2/core/accounts").length,1);
 const body=f.calls[0].opts.body;
 assert.equal(body.identity.country,"TH");assert.equal(body.dashboard,"full");
 assert.equal(body.defaults.responsibilities.losses_collector,"stripe");
 const status=await f.run({action:"sync"});
 assert.equal(status.chargesEnabled,true);assert.equal(status.paymentEnabled,false);
 assert.equal(status.connectedAccountMasked,"acct_••••6789");
 assert.equal(JSON.stringify(status).includes(account.id),false);
 await assert.rejects(f.run({action:"promptpay",acknowledgeSandbox:true}),/ALREADY_REQUESTED/);
});
test("admin read-only, other tenant cannot mutate, no arbitrary tenant override",async()=>{
 const admin=fixture("admin");
 assert.equal((await admin.run({action:"status"})).paymentEnabled,false);
 await assert.rejects(admin.run({action:"onboarding",entityType:"company",acknowledgeSandbox:true}),/OWNER_ONLY/);
 const other=fixture("owner","tenant-other-123");
 assert.equal((await other.run({action:"status"})).onboardingEnabled,false);
 await assert.rejects(other.run({action:"onboarding",entityType:"company",acknowledgeSandbox:true}),/DISABLED/);
 await assert.rejects(other.run({action:"status",tenantId}),/REQUEST_INVALID/);
 assert.equal(other.calls.length,0);
});
test("source UI opt-in remains gated by actual sandbox readiness",()=>{
 const admin=readFileSync("react-app/src/pages/AdminPage.jsx","utf8");
 assert.match(admin,/<StripeConnectDeliveryCard isOwner=/);
 assert.match(admin,/checked=\{storeForm.deliveryStripeEnabled\} disabled=\{!storeForm.deliveryStripeEnabled&&!stripeConnectReady\}/);
 const rules=readFileSync("firestore.rules","utf8");
 assert.match(rules,/match \/stripeConnectDeliveryAccounts\/\{path=\*\*\} \{ allow read, write: if false; \}/);
 const client=readFileSync("react-app/src/data/stripeConnectDeliveryApi.js","utf8");
 assert.match(client,/getStripeConnectDeliveryAccount/);
 assert.doesNotMatch(client,/sk_test_|whsec_/);
});
