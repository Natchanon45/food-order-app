// Only an explicit server rejection permits replacing the uploaded evidence.
// For ambiguous transport errors retry the same path, which is idempotent.
export function classifyLateSlipFailure(error) {
  const code=String(error?.code||"").replace(/^functions\//,"");
  const message=String(error?.message||"");
  if(code==="already-exists"&&message==="BANK_SLIP_DUPLICATE")return "duplicate";
  if((code==="invalid-argument"&&message==="COMPANION_LATE_SLIP_INVALID")||
     (code==="failed-precondition"&&message==="COMPANION_SLIP_NOT_CONFIRMED"))return "invalid";
  return "unconfirmed";
}
