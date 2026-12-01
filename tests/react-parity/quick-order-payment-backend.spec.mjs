import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const S=require("../../functions/quick-order-payment-store");
const P=require("../../functions/quick-order-stripe-policy");
const Q=require("../../functions/quick-order-payment")._test;
const M=require("../../functions/quick-order-pg-connect");
const D=require("../../functions/pg-connect-delivery-admission");
const R=require("../../functions/platform-connect-receiver-policy");
const policy=require("../../functions/quick-order-payment-policy");
const now=Date.now(),tenantId="tenant-fixture-1",uid="cashier-fixture-1",displayId="quick-order-fixture",orderId="walkin-fixture-1";
const store={quickOrderElectronicPaymentMethod:"stripe_connect",promptPayId:"0810000000",promptPayName:"Test",bankName:"SCB",bankAccountNumber:"1234567890",bankAccountName:"Test"};
const base={tenantId,displayId,orderId,method:"stripe_connect",environment:"test",accountId:"acct_fixture12345",paymentId:"a".repeat(64),billNo:"B261202-00001",reservedAtMs:now-10000,expiresAtMs:now+2000000,amountSatang:20000,sessionId:"cs_test_fixture12345",state:"checkout_open"};
const session={object:"checkout.session",id:base.sessionId,livemode:false,mode:"payment",currency:"thb",amount_total:base.amountSatang,client_reference_id:base.paymentId,metadata:P.metadata(base),status:"complete",payment_status:"paid",payment_intent:"pi_fixture12345"};
const intent={object:"payment_intent",id:session.payment_intent,livemode:false,status:"succeeded",currency:"thb",amount:20000,amount_received:20000,metadata:P.metadata(base)};
const proof=P.paidProof(base,session,intent);
const body={id:orderId,displayId,paymentMethod:"stripe_connect",serviceType:"takeaway",items:[{menuId:"menu-fixture-1",qty:2}]};
test("Stripe POS has a distinct signed purpose and exactly the server-priced amount",()=>{
 const p=P.body(base);
 assert.equal(p.get("metadata[purpose]"),"penguin_connect_quick_order");
 assert.equal(p.get("line_items[0][price_data][unit_amount]"),"20000");
 assert.match(p.get("success_url"),/quick-order-payment-return/);
 assert.ok(proof);
 for(const patch of [{amount_total:20001},{livemode:true},{id:"cs_test_wrong12345"},{metadata:{...session.metadata,purpose:"penguin_connect_delivery"}},{payment_status:"unpaid"}])assert.equal(P.paidProof(base,{...session,...patch},intent),null);
 for(const patch of [{amount_received:100},{status:"processing"},{livemode:true},{transfer_data:{}},{application_fee_amount:1}])assert.equal(P.paidProof(base,session,{...intent,...patch}),null);
 assert.equal(P.expiredProof(base,{...session,status:"expired",payment_status:"unpaid"}),null);
 assert.ok(P.expiredProof(base,{...session,status:"expired",payment_status:"unpaid",payment_intent:null}));
 const event={object:"event",livemode:false,account:base.accountId,id:"evt_fixture",type:"checkout.session.completed",data:{object:session}};
 assert.equal(P.eventMatches(base,event),true);
 assert.equal(P.eventMatches(base,{...event,account:"acct_other12345"}),false);
});
test("sandbox opt-in and tenant membership are mandatory",()=>{
 const env={GCLOUD_PROJECT:"chat-45754",PENGUIN_QUICK_ORDER_PAYMENT_ENABLED:"1",PENGUIN_PG_CONNECT_TEST_TENANT_ID:tenantId,PENGUIN_STRIPE_CONNECT_SANDBOX_TENANT_ID:tenantId};
 assert.equal(Q.gate(tenantId,env),true);
 assert.equal(Q.gate(tenantId,{...env,PENGUIN_QUICK_ORDER_PAYMENT_ENABLED:"0"}),false);
 assert.equal(Q.gate("other-tenant",env),false);
 assert.throws(()=>S.context({active:true,role:"cashier",tenantId:"other-tenant"},tenantId,uid));
 assert.throws(()=>S.context({active:true,role:"kitchen",tenantId},tenantId,uid));
 assert.equal(S.context({active:true,role:"cashier",tenantId},tenantId,uid).uid,uid);
});
function memoryDb(seed){
 const rows=new Map(Object.entries(seed));
 class Ref{
  constructor(path){this.path=path;this.id=path.split("/").at(-1);}
  collection(name){return new Col(this.path+"/"+name)}
  async get(){return snap(this)}
 }
 class Col{constructor(path){this.path=path}doc(id){return new Ref(this.path+"/"+id)}}
 const snap=ref=>({ref,id:ref.id,updateTime:{seconds:10,nanoseconds:1},exists:rows.has(ref.path),data:()=>rows.get(ref.path)});
 const db={collection:n=>new Col(n),rows,runTransaction:async fn=>{
  const writes=[];const tx={get:async r=>{assert.equal(writes.length,0,"all reads precede writes");return snap(r)},getAll:async(...r)=>{assert.equal(writes.length,0);return r.map(snap)},
    create:(r,v)=>{assert.ok(!rows.has(r.path));writes.push([r,v,false])},set:(r,v,o)=>writes.push([r,v,o?.merge]),update:(r,v)=>writes.push([r,v,true])};
  const result=await fn(tx);
  for(const [r,v,merge] of writes)rows.set(r.path,merge?{...rows.get(r.path),...v}:v);
  return result;
 }};
 return db;
}
const root="tenants/"+tenantId,reg=root+"/quickOrderPaymentRegisters/"+displayId,draft=root+"/quickOrderPaymentDrafts/"+orderId,order=root+"/orders/"+orderId;
function seeded(){
 return memoryDb({[root]:{active:true,businessType:"restaurant_cafe"},[root+"/settings/store"]:store,[root+"/menus/menu-fixture-1"]:{name:"Test",price:100},["stripeConnectDeliveryAccounts/"+tenantId]:{environment:"test",accountId:base.accountId}});
}
test("reservation has no operational order, repeats same id safely, blocks a second draft",async()=>{
 const db=seeded(),ctx={tenantId,uid};
 const a=await S.reserve(db,ctx,body,{now,stripeAccount:base.accountId});
 assert.equal(a.amountSatang,20000);assert.equal(db.rows.has(order),false);assert.equal(db.rows.get(reg).orderId,orderId);
 assert.equal((await S.reserve(db,ctx,body,{now,stripeAccount:base.accountId})).paymentId,a.paymentId);
 await assert.rejects(()=>S.reserve(db,ctx,{...body,items:[{menuId:"menu-fixture-1",qty:3}]},{now,stripeAccount:base.accountId}),/REFERENCE_CONFLICT/);
 await assert.rejects(()=>S.reserve(db,ctx,{...body,id:"walkin-other-2"},{now,stripeAccount:base.accountId}),/PREVIOUS_BILL_OPEN/);
});
test("settlement creates exactly one paid walk-in and counter; no order on invalid proof",async()=>{
 const db=seeded(),ctx={tenantId,uid};
 const a=await S.reserve(db,ctx,body,{now,stripeAccount:base.accountId});
 const d={...a,state:"checkout_open",sessionId:base.sessionId};
 db.rows.set(draft,d);
 const good={method:d.method,amountSatang:d.amountSatang,reference:intent.id,accountId:d.accountId,sessionId:d.sessionId,paymentId:d.paymentId,verified:true};
 await assert.rejects(()=>S.finishPaid(db,d,{...good,amountSatang:1}),/PROOF_INVALID/);
 await assert.rejects(()=>S.finishPaid(db,d,{...good,verified:false}),/PROOF_INVALID/);
 assert.equal(db.rows.has(order),false);
 const paid=await S.finishPaid(db,d,good,{now});
 assert.equal(paid.paymentStatus,"paid");assert.equal(paid.orderType,"walkin");assert.equal(paid.status,"pending");assert.equal(paid.totalAmount,200);
 assert.equal(db.rows.get(draft).terminalVerified,true);
 assert.equal((await S.finishPaid(db,d,good,{now})).id,paid.id);
 assert.equal([...db.rows.keys()].filter(k=>k.includes("/orders/")).length,1);
});
test("expired checkout does not release without verified Stripe scope",async()=>{
 const db=seeded(),ctx={tenantId,uid},a=await S.reserve(db,ctx,body,{now,stripeAccount:base.accountId});
 const d={...a,state:"checkout_open",sessionId:base.sessionId};db.rows.set(draft,d);
 const x={method:d.method,state:"expired",accountId:d.accountId,paymentId:d.paymentId,sessionId:d.sessionId,verified:true};
 await assert.rejects(()=>S.closeUnpaid(db,d,{...x,verified:false}),/RECONCILIATION/);
 assert.equal(db.rows.get(draft).state,"checkout_open");
 await S.closeUnpaid(db,d,x);
 assert.equal(db.rows.get(draft).terminalVerified,true);assert.equal(db.rows.has(order),false);
});
test("PG Connect matches one counter bill, blocks overlapping Delivery or a duplicate amount",()=>{
 const data={...store,quickOrderElectronicPaymentMethod:"promptpay"},snap={data:()=>data,updateTime:{seconds:10,nanoseconds:1}};
 const r=R.receiver(snap,"tenant"),link={confirmed:true,revision:r.revision,confirmedMs:now-60000};
 const d={tenantId,orderId,method:"promptpay",state:"awaiting",amountSatang:20000,reservedAtMs:now-10000,expiresAtMs:now-10000+300000,receiverRevision:policy.promptPayReceiver(data).revision};
 const n={id:"notice1",source:"line_scb_connect",receiverSuffix:"X-7890",receiverRevision:r.revision,amountSatang:20000,observedMs:now-1000,receivedMs:now-500,bankMs:now-2000,timeBasis:"bank_display_time"};
 const a={drafts:[{order:d}],orders:[],notices:[n],notice:n,store:snap,link,tenantId,now,timeMatch:D.timeMatch,deliveryWindow:D.windowOf};
 assert.equal(M.pick(a).selected.order.orderId,orderId);
 assert.equal(M.pick({...a,drafts:[...a.drafts,{order:{...d,orderId:"another-order"}}]}).selected,null);
 assert.equal(M.pick({...a,notices:[n,{...n,id:"notice2"}]}).selected,null);
 const delivery={tenantId,orderType:"delivery",paymentMethod:"promptpay",status:"pending",totalAmount:200,createdAt:{toMillis:()=>d.reservedAtMs},paymentQrStartedAtUTC:new Date(d.reservedAtMs).toISOString(),paymentQrExpiresAtUTC:new Date(d.expiresAtMs).toISOString()};
 assert.deepEqual(M.pick({...a,orders:[{order:delivery}]}),{blocked:true,selected:null});
});
test("signed listener and close-table guard are wired without enabling the pilot",()=>{
 assert.match(readFileSync("functions/stripe-connect-delivery-checkout.js","utf8"),/verifyWebhook[\s\S]*penguin_connect_quick_order/);
 assert.match(readFileSync("functions/operational-orders.js","utf8"),/table.quickOrderPaymentId\) conflict/);
 assert.match(readFileSync("functions/index.js","utf8"),/exports.quickOrderPayment=/);
});

test("private short link opens only the locked, unexpired test Checkout, and closes when paid",async()=>{
 const db=seeded(),ctx={tenantId,uid};
 const d=await S.reserve(db,ctx,body,{now,stripeAccount:base.accountId});
 const checkoutUrl="https://checkout.stripe.com/c/pay/"+base.sessionId+"#fixture";
 db.rows.set(draft,{...d,state:"checkout_open",sessionId:base.sessionId,checkoutUrl});
 assert.equal(await Q.resolveLink(db,d.linkToken,now),checkoutUrl);
 assert.equal(await Q.resolveLink(db,"b".repeat(48),now),"");
 assert.equal(await Q.resolveLink(db,d.linkToken,now+36*60000),"");
 db.rows.set(draft,{...db.rows.get(draft),checkoutUrl:"https://example.com/phishing"});
 assert.equal(await Q.resolveLink(db,d.linkToken,now),"");
 db.rows.set(draft,{...db.rows.get(draft),checkoutUrl,state:"paid"});
 assert.equal(await Q.resolveLink(db,d.linkToken,now),"");
});
test("register acknowledgement only clears a verified terminal attempt; history remains",async()=>{
 const db=seeded(),ctx={tenantId,uid},d=await S.reserve(db,ctx,body,{now,stripeAccount:base.accountId});
 await assert.rejects(()=>S.acknowledge(db,ctx,displayId,orderId),/RECONCILIATION/);
 db.rows.set(draft,{...d,state:"checkout_open",sessionId:base.sessionId});
 await S.closeUnpaid(db,db.rows.get(draft),{method:d.method,state:"expired",accountId:d.accountId,paymentId:d.paymentId,sessionId:base.sessionId,verified:true});
 await S.acknowledge(db,ctx,displayId,orderId);
 assert.equal(db.rows.get(reg).orderId,"");assert.equal(db.rows.has(draft),true);
});

function promptSeed(){
 const db=seeded(),data={...store,quickOrderElectronicPaymentMethod:"promptpay"};
 db.rows.set(root+"/settings/store",data);
 const pair="platformPrivateSettings/connectPairingUatV1/tenantPairings/"+tenantId;
 const r=R.receiver({data:()=>data,updateTime:{seconds:10,nanoseconds:1}},"tenant");
 db.rows.set(pair,{receiverBinding:{confirmed:true,revision:r.revision,confirmedMs:now-60000}});
 return {db,pair,ctx:{tenantId,uid},request:{...body,paymentMethod:"promptpay"}};
}
test("PromptPay observation is not settlement; verified cashier action creates one bill and one print claim",async()=>{
 const {db,pair,ctx,request}=promptSeed();
 const d=await S.reserve(db,ctx,request,{now});
 assert.equal(d.state,"awaiting");assert.equal(d.expiresAtMs-now,300000);assert.equal(db.rows.has(order),false);
 const noticeId="notice-fixture-123",eventId="a".repeat(64),p={method:"promptpay",amountSatang:20000,reference:noticeId,uid,verified:true};
 await assert.rejects(()=>S.finishPaid(db,d,p),/PROOF_INVALID/);
 await assert.rejects(()=>S.claimAutoPrint(db,ctx,displayId,orderId),/RECONCILIATION/);
 const observed={...d,state:"observed",noticeId,noticeEventId:eventId};
 db.rows.set(draft,observed);
 db.rows.set(pair+"/notices/"+noticeId,{tenantId,id:noticeId,eventId,amountSatang:20000});
 db.rows.set(pair+"/deliveryNoticeClaims/"+eventId,{tenantId,orderId,noticeId,kind:"quick_order"});
 await assert.rejects(()=>S.closePromptPayUnpaid(db,ctx,displayId,orderId,{now:now+400000}),/RECONCILIATION/);
 assert.equal(db.rows.has(order),false);
 const paid=await S.finishPaid(db,observed,p,{now});
 assert.equal(paid.paymentStatus,"paid");assert.equal(paid.cashierManualBankReceiptAttested,true);
 assert.equal(await S.claimAutoPrint(db,ctx,displayId,orderId),true);
 assert.equal(await S.claimAutoPrint(db,ctx,displayId,orderId),false);
 assert.equal((await S.finishPaid(db,observed,p)).id,orderId);
 const E=require("../../functions/tenant-telegram-events")._privateForTests;
 const events=E.orderEvents(tenantId,orderId,null,paid);
 assert.equal(events.length,1);assert.equal(events[0].kind,"pos_paid");assert.equal(events[0].purposes.length,3);
 for(const purpose of events[0].purposes){
  const msg=E.textFor(events[0],purpose);assert.match(msg,/ออร์เดอร์หน้าร้าน/);assert.match(msg,/200.00 บาท/);assert.doesNotMatch(msg,/Delivery|Lalamove/);
 }
 assert.equal(E.orderEvents(tenantId,orderId,paid,paid).length,0);
 assert.equal(E.orderEvents(tenantId,orderId,null,{...paid,cashierManualBankReceiptAttested:false}).length,0);
 assert.ok(require("../../functions/lk-shop-notifications")._privateForTests.kindLabels.pos_paid);
});
test("Unmatched expired PromptPay cannot auto close before grace or create a paid bill",async()=>{
 const {db,ctx,request}=promptSeed();
 const d=await S.reserve(db,ctx,request,{now});
 await assert.rejects(()=>S.closePromptPayUnpaid(db,ctx,displayId,orderId,{now:now+300001}),/RECONCILIATION/);
 await S.closePromptPayUnpaid(db,ctx,displayId,orderId,{now:now+360001});
 assert.equal(db.rows.get(draft).state,"expired");assert.equal(db.rows.get(draft).unpaidBankAccountAttested,true);assert.equal(db.rows.has(order),false);
 await S.acknowledge(db,ctx,displayId,orderId);
 assert.equal(db.rows.get(reg).orderId,"");
});
