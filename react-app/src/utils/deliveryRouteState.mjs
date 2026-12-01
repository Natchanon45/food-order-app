// Invalidate the preceding address/method's quote immediately, including
// the render before an asynchronous effect starts. A failed quote is
// unknown, not a free delivery.
export function routeRequestKey({tenantId, latitude, longitude, provider, paymentMethod, address, manualMode, revision}) {
  return JSON.stringify([tenantId,latitude,longitude,provider,provider==="lalamove"?paymentMethod:"",provider==="lalamove"?String(address||"").trim():"",manualMode,revision]);
}
export function currentDeliveryRouteState(state,key,requiresRoute) {
  if (!requiresRoute) return {pending:false,route:null,quote:null,error:""};
  if (state.key !== key) return {pending:true,route:null,quote:null,error:""};
  return state;
}
export function quoteFailureDetail(error) {
  const detail=String(error?.details?.providerError || error?.serverResponse?.providerError || error?.message || error?.code || "");
  return /ERR_OUT_OF_SERVICE_AREA|LALAMOVE_COD_UNAVAILABLE/.test(detail) ? detail : "LALAMOVE_QUOTATION_FAILED";
}
