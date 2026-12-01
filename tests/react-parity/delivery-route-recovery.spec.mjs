import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { routeRequestKey,currentDeliveryRouteState,quoteFailureDetail } from "../../react-app/src/utils/deliveryRouteState.mjs";
const input={tenantId:"tenant-a",latitude:13.7,longitude:100.6,provider:"lalamove",paymentMethod:"promptpay",address:"test",manualMode:false,revision:0};
const key=routeRequestKey(input);
const ready={key,pending:false,route:null,quote:{quotationId:"quote-a",fee:59},error:""};
test("old quote cannot be reused for another address, payment method, tenant or retry",()=>{
 assert.equal(currentDeliveryRouteState(ready,key,true).quote.fee,59);
 for(const patch of [{latitude:13.8},{address:"other"},{paymentMethod:"cod"},{tenantId:"tenant-b"},{revision:1}]){
  const next=currentDeliveryRouteState(ready,routeRequestKey({...input,...patch}),true);
  assert.equal(next.pending,true);assert.equal(next.quote,null);
 }
 assert.equal(currentDeliveryRouteState(ready,key,false).quote,null);
});
test("provider failure remains an unknown fee, with safe localized error classification",()=>{
 const failed={key,pending:false,route:null,quote:null,error:quoteFailureDetail({code:"functions/internal"})};
 assert.equal(failed.error,"LALAMOVE_QUOTATION_FAILED");
 assert.equal(currentDeliveryRouteState(failed,key,true).quote,null);
 assert.equal(quoteFailureDetail({code:"functions/failed-precondition",message:"LALAMOVE_COD_UNAVAILABLE"}),"LALAMOVE_COD_UNAVAILABLE");
 assert.equal(quoteFailureDetail({details:{providerError:"ERR_OUT_OF_SERVICE_AREA"}}),"ERR_OUT_OF_SERVICE_AREA");
});
test("checkout and review require verified delivery fee, and both public callables have bounded CPU allocation",()=>{
 const page=fs.readFileSync("react-app/src/pages/DeliveryPage.jsx","utf8");
 const modal=fs.readFileSync("react-app/src/components/DeliveryCheckoutReviewDialog.jsx","utf8");
 assert.match(page,/!deliveryLocation \|\| !feeConfirmed/);
 assert.match(page,/feeConfirmed \? money\(deliveryFee\) : "—"/);
 assert.match(page,/onRetryRoute=/);
 assert.match(modal,/routeReady \? money\(fee\)/);
 assert.match(modal,/\|\| !routeReady \|\| !storeReady/);
 assert.match(fs.readFileSync("functions/lalamove-dispatch.js","utf8"),/exports.quotePublicLalamoveDelivery = onCall\(\{[^\n]*cpu: "gcf_gen1"/);
 assert.match(fs.readFileSync("functions/public-delivery-submit.js","utf8"),/timeoutSeconds: 35, memory: "256MiB", cpu: "gcf_gen1"/);
});
