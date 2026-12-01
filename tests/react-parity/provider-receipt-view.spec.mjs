import test from "node:test";
import assert from "node:assert/strict";
import {projectProviderReceiptHistory as project,providerReceiptActorKey as actorKey} from "../../react-app/src/data/providerReceiptHistory.mjs";
const row={id:"a".repeat(64),provider:"example",source:"provider",currency:"THB",amountMinor:9900,
 occurredAt:"2026-11-26T01:59:00.000Z",recordedAt:"2026-11-26T02:00:00.000Z",paymentVerified:false};
const response={scope:"tenant",paymentVerified:false,items:[row],hasMore:false};
test("provider history projects safe display fields only",()=>{
 const result=project({...response,items:[{...row,fingerprint:"private"}]},"tenant");
 assert.deepEqual(result.items[0],{id:row.id,provider:row.provider,amountMinor:9900,occurredAt:row.occurredAt,recordedAt:row.recordedAt});
 assert.equal(project({...response,items:[]},"tenant").items.length,0);
});
test("provider history rejects wrong scope and false settlement claims",()=>{
 assert.throws(()=>project(response,"platform"));
 assert.throws(()=>project({...response,paymentVerified:true},"tenant"));
 for(const patch of [{source:"android"},{paymentVerified:true},{amountMinor:0},{occurredAt:"invalid"}])
  assert.throws(()=>project({...response,items:[{...row,...patch}]},"tenant"));
});
test("provider history rejects duplicate IDs and excess rows",()=>{
 assert.throws(()=>project({...response,items:[row,row]},"tenant"));
 assert.throws(()=>project(response,"tenant",0));
});

test("history remounts for a different authenticated actor, tenant or role and hides on auth loss",()=>{
 const auth={status:"ready",user:{uid:"uid-a"},profile:{active:true,role:"owner",tenantId:"tenant-a"}};
 const first=actorKey("tenant",auth);
 assert.ok(first);
 for(const changed of [{...auth,user:{uid:"uid-b"}},{...auth,profile:{...auth.profile,tenantId:"tenant-b"}},{...auth,profile:{...auth.profile,role:"admin"}}])assert.notEqual(actorKey("tenant",changed),first);
 for(const invalid of [{...auth,status:"loading"},{...auth,user:null},{...auth,profile:{...auth.profile,active:false}},{...auth,profile:{...auth.profile,role:"cashier"}},{...auth,profile:{...auth.profile,tenantId:""}}])assert.equal(actorKey("tenant",invalid),null);
 assert.equal(actorKey("platform",auth),null);
 assert.ok(actorKey("platform",{...auth,profile:{active:true,role:"super_admin"}}));
});
