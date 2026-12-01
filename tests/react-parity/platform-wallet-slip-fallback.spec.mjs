import test from "node:test";
import assert from "node:assert/strict";
import draft from "../../functions/platform-promptpay-wallet-draft.js";
const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const topup="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const tenant="pilot-shop";
function fixture(){
 const path="platformPromptPayWalletDraftsV1/"+id;
 const active="tenants/"+tenant+"/platformPromptPayWalletDraftStateV1/active";
 const rows=new Map([[path,{id,tenantId:tenant,amountSatang:10000,status:"draft",payable:false,postedToRealWallet:false}],[active,{referenceId:id}]]);
 const ref=path=>({path,doc:n=>ref(path+"/"+n),collection:n=>ref(path+"/"+n)});
 const db={collection:ref};
 const tx={get:async r=>({data:()=>rows.get(r.path)}),set:(r,v)=>rows.set(r.path,v),delete:r=>rows.delete(r.path)};
 return {rows,path,active,db,tx};
}
test("existing slip reference links once to exact same tenant and amount; draft never becomes payable or paid",async()=>{
 const {rows,path,active,db,tx}=fixture();
 const link=await draft.readSlipFallback(tx,db,tenant,id,10000,topup);
 assert.equal(rows.get(path).status,"draft");
 draft.finishSlipFallback(tx,link,123);
 assert.equal(rows.get(path).status,"slip_submitted");
 assert.equal(rows.get(path).fallbackTopupId,topup);
 assert.equal(rows.get(path).postedToRealWallet,false);
 assert.equal(rows.get(path).payable,false);
 assert.equal(rows.has(active),false);
 await assert.rejects(draft.readSlipFallback(tx,db,tenant,id,10000,topup),/NOT_AVAILABLE/);
});
test("different amount, another tenant, canceled or inactive request cannot link",async()=>{
 const {rows,path,active,db,tx}=fixture();
 await assert.rejects(draft.readSlipFallback(tx,db,tenant,id,9999,topup),/AMOUNT_MISMATCH/);
 await assert.rejects(draft.readSlipFallback(tx,db,"other-shop",id,10000,topup),/NOT_AVAILABLE/);
 rows.set(path,{...rows.get(path),status:"canceled"});
 await assert.rejects(draft.readSlipFallback(tx,db,tenant,id,10000,topup),/NOT_AVAILABLE/);
 rows.set(path,{...rows.get(path),status:"draft"});
 rows.delete(active);
 await assert.rejects(draft.readSlipFallback(tx,db,tenant,id,10000,topup),/NOT_AVAILABLE/);
 assert.equal(rows.get(path).postedToRealWallet,false);
});

test("fallback status recovers committed slip without declaring payment or exposing another tenant",async()=>{
 const {rows,path,active,db,tx}=fixture();
 rows.set("users/owner",{active:true,role:"owner",tenantId:tenant});
 rows.set("users/other",{active:true,role:"owner",tenantId:"other-shop"});
 for(const id of [tenant,"other-shop"])rows.set("tenants/"+id,{active:true});
 db.runTransaction=fn=>fn(tx);
 const read=uid=>draft.runDraft(db,{uid},{action:"fallback_status",referenceId:id});
 assert.equal((await read("owner")).state,"draft");
 await assert.rejects(read("other"),/NOT_AVAILABLE/);
 draft.finishSlipFallback(tx,await draft.readSlipFallback(tx,db,tenant,id,10000,topup),123);
 await assert.rejects(read("owner"),/NOT_AVAILABLE/);
 const topupPath="tenants/"+tenant+"/lalamoveWalletTopups/"+topup;
 rows.set(topupPath,{draftReferenceId:id,amount:100,currency:"THB",status:"pending"});
 const result=await read("owner");
 assert.deepEqual(result,{state:"slip_submitted",referenceId:id,amountSatang:10000,topupId:topup,payable:false});
 await assert.rejects(read("other"),/NOT_AVAILABLE/);
 rows.set(topupPath,{...rows.get(topupPath),amount:99});
 await assert.rejects(read("owner"),/NOT_AVAILABLE/);
});
