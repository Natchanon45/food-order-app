const date=value=>typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
// The key is local-only; the server continues to resolve scope from canonical auth.
export function providerReceiptActorKey(scope,authState){
 const {status,user,profile}=authState||{};
 if(status!=="ready"||!user?.uid||!profile||profile.active!==true)return null;
 if(scope==="platform"&&profile.role==="super_admin")return JSON.stringify([scope,user.uid]);
 if(scope==="tenant"&&["owner","admin"].includes(profile.role)&&typeof profile.tenantId==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(profile.tenantId))return JSON.stringify([scope,user.uid,profile.tenantId,profile.role]);
 return null;
}
export function projectProviderReceiptHistory(data,scope,limit=50){
 if(!["platform","tenant"].includes(scope)||data?.scope!==scope||data.paymentVerified!==false||
    typeof data.hasMore!=="boolean"||!Array.isArray(data.items)||data.items.length>limit)throw Error("INVALID_PROVIDER_HISTORY");
 const seen=new Set();
 const items=data.items.map(row=>{
  if(!row||typeof row.id!=="string"||!/^[a-f0-9]{64}$/.test(row.id)||seen.has(row.id)||
     typeof row.provider!=="string"||!/^[a-z][a-z0-9_-]{0,31}$/.test(row.provider)||
     row.source!=="provider"||row.currency!=="THB"||row.paymentVerified!==false||
     !Number.isSafeInteger(row.amountMinor)||row.amountMinor<=0||row.amountMinor>10000000000||
     !date(row.occurredAt)||!date(row.recordedAt))throw Error("INVALID_PROVIDER_RECEIPT");
  seen.add(row.id);
  return {id:row.id,provider:row.provider,amountMinor:row.amountMinor,occurredAt:row.occurredAt,recordedAt:row.recordedAt};
 });
 return {items,hasMore:data.hasMore};
}
