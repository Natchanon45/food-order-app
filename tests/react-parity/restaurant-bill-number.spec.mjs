import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const {bangkokBillDate,restaurantBillNumber,prepareRestaurantBillNumber}=require("../../functions/restaurant-bill-number");
const counters=new Map();
function fake(tenant){
 const ref={collection:n=>({doc:date=>tenant+"/"+n+"/"+date})};
 let writes=false;
 const tx={async get(key){assert.equal(writes,false,"reads must precede writes");return {exists:counters.has(key),data:()=>counters.get(key)};},set(key,value){writes=true;counters.set(key,value);}};
 return {ref,tx};
}
async function issue(tenant,now){const {tx,ref}=fake(tenant);return (await prepareRestaurantBillNumber(tx,ref,new Date(now))).commit();}
test("Bangkok midnight rolls date independently of UTC; all channels use one tenant/day counter",async()=>{
 const a="2026-12-01T16:59:59Z",b="2026-12-01T17:00:00Z";
 assert.equal(bangkokBillDate(new Date(a)),"261201");
 assert.equal(await issue("shop-one",a),"B261201-00001");
 assert.equal(await issue("shop-one",a),"B261201-00002");
 assert.equal(await issue("shop-two",a),"B261201-00001");
 assert.equal(await issue("shop-one",b),"B261202-00001");
 assert.equal(await issue("shop-one",b),"B261202-00002");
});
test("legacy issued receipts and existing counter are preserved; reject malformed counters",async()=>{
 assert.equal(restaurantBillNumber({id:"02c65353-e216-uuid"}),"02C65353-E21");
 assert.equal(restaurantBillNumber({id:"old",billNo:"B261201-00008"}),"B261201-00008");
 counters.set("existing/orderBillCounters/261201",{lastNumber:8});
 assert.equal(await issue("existing","2026-12-01T01:00:00Z"),"B261201-00009");
 counters.set("invalid/orderBillCounters/261201",{lastNumber:-1});
 await assert.rejects(issue("invalid","2026-12-01T01:00:00Z"),/BILL_NUMBER_COUNTER_INVALID/);
});
test("all four active restaurant intake routes write server-generated bill number",()=>{
 for(const path of ["public-delivery-submit","public-guest-order-intake","operational-orders"]){
  const s=readFileSync("functions/"+path+".js","utf8");
  assert.match(s,/prepareRestaurantBillNumber\(/);
  assert.match(s,/billNo\s*[,}]/);
 }
 const s=readFileSync("react-app/src/pages/DeliverySuccessPage.jsx","utf8");
 assert.match(s,/id="receiptNumber">\{successView.billNo\}/);
 assert.match(s,/cashier_documents.receipt.bill_number/);
});
