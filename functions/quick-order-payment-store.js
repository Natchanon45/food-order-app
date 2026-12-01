"use strict";
// Private, server-only payment drafts. No order, kitchen work or revenue
// exists before independently verified settlement.
const {createHash,randomBytes}=require("node:crypto");
const {FieldValue}=require("firebase-admin/firestore");
const {prepareRestaurantBillNumber}=require("./restaurant-bill-number");
const P=require("./quick-order-payment-policy");
const ID=/^[A-Za-z0-9_-]{8,128}$/;
const DISPLAY=/^quick-order-[A-Za-z0-9_-]{1,128}$/;
const fail=code=>{throw Error(code);};
const hash=s=>createHash("sha256").update(s).digest("hex");
const LOCKED=new Set(["reserved","awaiting","checkout_open","observed","review"]);
const roles=new Set(["owner","admin","manager","cashier"]);
const eligible=t=>t?.active===true&&["both","restaurant_cafe"].includes(t.businessType||"both")&&!t.operationalSuspended&&!t.revenueShareSuspended&&!t.hybridBillingSuspended&&t.status!=="suspended"&&!["expired","suspended"].includes(String(t.subscriptionStatus||"").toLowerCase());
function refs(db,tenantId,displayId,orderId){
 const tenant=db.collection("tenants").doc(tenantId);
 return {tenant,store:tenant.collection("settings").doc("store"),register:tenant.collection("quickOrderPaymentRegisters").doc(displayId),
  ...(orderId?{draft:tenant.collection("quickOrderPaymentDrafts").doc(orderId),order:tenant.collection("orders").doc(orderId)}:{})};
}
function context(profile,tenantId,uid){
 if(!uid||profile?.active!==true||!roles.has(profile.role)||profile.tenantId!==tenantId||!ID.test(tenantId||""))fail("POS_PAYMENT_PERMISSION");
 return {tenantId,uid};
}
function tableFree(row){
 return row&&row.active!==false&&row.isActive!==false&&row.is_active!==false&&!row.orderToken&&!row.walkInOrderId&&!row.quickOrderPaymentId&&
  String(row.status||row.tableStatus||"available").toLowerCase()==="available";
}
function tableClaim(id,now){
 return {status:"occupied",tableStatus:"occupied",occupied:true,isOccupied:true,available:false,isAvailable:false,isOpen:true,
  walkInOrderId:id,quickOrderPaymentId:id,occupancyType:"walkin",walkInOccupiedAt:now,updatedAt:FieldValue.serverTimestamp()};
}
function tableRelease(){
 return {status:"available",tableStatus:"available",occupied:false,isOccupied:false,available:true,isAvailable:true,isOpen:false,
  walkInOrderId:FieldValue.delete(),quickOrderPaymentId:FieldValue.delete(),walkInQueueNo:FieldValue.delete(),walkInOccupiedAt:FieldValue.delete(),
  occupancyType:"available",updatedAt:FieldValue.serverTimestamp()};
}
function requestedSignature(body){
 return hash(JSON.stringify([body.displayId,body.id,body.paymentMethod,body.serviceType,String(body.tableCode||"").trim(),String(body.note||"").trim(),
  body.items.map(i=>[i.menuId,i.qty,String(i.note||"")])]));
}
async function reserve(db,ctx,body,{now=Date.now(),stripeAccount=null}={}){
 if(!DISPLAY.test(body?.displayId||"")||!ID.test(body?.id||"")||!Array.isArray(body.items)||!body.items.length||body.items.length>100||
  body.items.some(i=>!ID.test(i?.menuId||"")))fail("POS_PAYMENT_REQUEST_INVALID");
 const {tenantId,uid}=ctx,r=refs(db,tenantId,body.displayId,body.id);
 const signature=requestedSignature(body);
 return db.runTransaction(async tx=>{
  const [shop,store,reg,prior,canonical]=await tx.getAll(r.tenant,r.store,r.register,r.draft,r.order);
  if(!eligible(shop.data()))fail("POS_PAYMENT_STORE_UNAVAILABLE");
  if(prior.exists){
   const d=prior.data();
   if(d.tenantId!==tenantId||d.displayId!==body.displayId||d.uid!==uid||d.signature!==signature||reg.data()?.orderId!==body.id)fail("POS_PAYMENT_REFERENCE_CONFLICT");
   return d;
  }
  if(canonical.exists)fail("POS_PAYMENT_REFERENCE_CONFLICT");
  const previousId=reg.data()?.orderId;
  if(previousId){
   if(!ID.test(previousId))fail("POS_PAYMENT_REFERENCE_CONFLICT");
   const prev=(await tx.get(r.tenant.collection("quickOrderPaymentDrafts").doc(previousId))).data();
   if(!prev||!P.mayReplace(prev))fail("POS_PAYMENT_PREVIOUS_BILL_OPEN");
  }
  const ids=[...new Set(body.items.map(i=>i.menuId))];
  const menus=await tx.getAll(...ids.map(i=>r.tenant.collection("menus").doc(i)));
  const priced=P.priceCounterOrder(body,new Map(menus.filter(m=>m.exists).map(m=>[m.id,m.data()])),store.data());
  let table=null;
  if(priced.tableCode){
   const col=r.tenant.collection("tables"),direct=await tx.get(col.doc(priced.tableCode));
   const found=direct.exists?direct:(await tx.get(col.where("code","==",priced.tableCode).limit(2))).docs?.[0];
   if(!found?.exists||!tableFree(found.data()))fail("POS_PAYMENT_TABLE_UNAVAILABLE");
   table=found;
  }
  let receiver=null;
  if(priced.paymentMethod==="promptpay"){
   receiver=P.promptPayReceiver(store.data());
   const pair=(await tx.get(db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(tenantId))).data();
   const R=require("./platform-connect-receiver-policy"),current=R.receiver(store,"tenant");
   if(!R.view(current,pair?.receiverBinding).confirmed||!Number.isSafeInteger(pair.receiverBinding.confirmedMs)||pair.receiverBinding.confirmedMs>now)
    fail("POS_PAYMENT_RECEIVER_UNCONFIRMED");
  }else{
   const account=(await tx.get(db.collection("stripeConnectDeliveryAccounts").doc(tenantId))).data();
   if(!stripeAccount||!/^acct_[A-Za-z0-9]{8,240}$/.test(stripeAccount)||account?.environment!=="test"||account.accountId!==stripeAccount)
    fail("POS_PAYMENT_STRIPE_UNAVAILABLE");
  }
  const bill=await prepareRestaurantBillNumber(tx,r.tenant,new Date(now));
  const billNo=bill.commit();
  const linkToken=receiver?"":randomBytes(24).toString("hex");
  const d={tenantId,uid,displayId:body.displayId,orderId:body.id,billNo,signature,method:priced.paymentMethod,
   amountSatang:priced.amountSatang,priced,tableId:table?.id||"",tableName:String(table?.data()?.name||""),
   state:receiver?"awaiting":"reserved",reservedAtMs:now,expiresAtMs:now+(receiver?5:35)*60000,
   ...(receiver?{receiverRevision:receiver.revision,recipientId:receiver.recipientId,recipientName:receiver.recipientName}:
    {environment:"test",accountId:stripeAccount,paymentId:randomBytes(32).toString("hex"),linkToken}),
   createdAt:FieldValue.serverTimestamp()};
  tx.create(r.draft,d);
  if(linkToken)tx.create(db.collection("quickOrderPaymentLinks").doc(hash(linkToken)),{tenantId,orderId:body.id,displayId:body.displayId,expiresAtMs:d.expiresAtMs});
  tx.set(r.register,{tenantId,displayId:body.displayId,orderId:body.id,updatedAt:FieldValue.serverTimestamp()});
  if(table)tx.update(table.ref,tableClaim(body.id,new Date(now).toISOString()));
  return d;
 });
}
async function current(db,{tenantId},displayId){
 if(!DISPLAY.test(displayId||""))fail("POS_PAYMENT_REQUEST_INVALID");
 const r=refs(db,tenantId,displayId);
 return db.runTransaction(async tx=>{
  const reg=(await tx.get(r.register)).data();
  if(!reg?.orderId)return null;
  if(!ID.test(reg.orderId))fail("POS_PAYMENT_REFERENCE_CONFLICT");
  const d=(await tx.get(r.tenant.collection("quickOrderPaymentDrafts").doc(reg.orderId))).data();
  if(!d||d.tenantId!==tenantId||d.displayId!==displayId)fail("POS_PAYMENT_REFERENCE_CONFLICT");
  return d;
 });
}
function queueDate(now){
 const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB-u-ca-gregory",{timeZone:"Asia/Bangkok",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(now)).map(v=>[v.type,v.value]));
 return p.year+"-"+p.month+"-"+p.day;
}
async function finishPaid(db,d,proof,{now=Date.now()}={}){
 const r=refs(db,d.tenantId,d.displayId,d.orderId);
 return db.runTransaction(async tx=>{
  const [draft,reg,order]=await tx.getAll(r.draft,r.register,r.order);
  const x=draft.data();
  if(!x||x.tenantId!==d.tenantId||x.displayId!==d.displayId||x.orderId!==d.orderId)fail("POS_PAYMENT_REFERENCE_CONFLICT");
  if(x.state==="paid"&&order.exists)return order.data();
  if(order.exists||reg.data()?.orderId!==d.orderId||!LOCKED.has(x.state)||x.amountSatang!==d.amountSatang||x.method!==d.method)fail("POS_PAYMENT_RECONCILIATION_REQUIRED");
  // Proof must come from a trusted server-side caller, never request.data.
  if(proof?.method!==x.method||proof.amountSatang!==x.amountSatang||proof.verified!==true||
   !ID.test(proof.reference||"")||(x.method==="stripe_connect"&&(!x.sessionId||proof.accountId!==x.accountId||proof.sessionId!==x.sessionId||proof.paymentId!==x.paymentId)))fail("POS_PAYMENT_PROOF_INVALID");
  if(x.method==="promptpay"){
   if(x.state!=="observed"||x.noticeId!==proof.reference||!ID.test(proof.uid||"")||!/^[a-f0-9]{64}$/.test(x.noticeEventId||""))fail("POS_PAYMENT_PROOF_INVALID");
   const pair=db.collection("platformPrivateSettings").doc("connectPairingUatV1").collection("tenantPairings").doc(x.tenantId);
   const [match,notice,store]=await tx.getAll(pair.collection("deliveryNoticeClaims").doc(x.noticeEventId),pair.collection("notices").doc(x.noticeId),r.store);
   const c=match.data(),n=notice.data();
   if(c?.kind!=="quick_order"||c.tenantId!==x.tenantId||c.orderId!==x.orderId||c.noticeId!==x.noticeId||
    n?.tenantId!==x.tenantId||n.id!==x.noticeId||n.eventId!==x.noticeEventId||n.amountSatang!==x.amountSatang||
    P.promptPayReceiver(store.data()).revision!==x.receiverRevision)fail("POS_PAYMENT_PROOF_INVALID");
  }
  const claim=r.tenant.collection("quickOrderPaymentProofs").doc(hash(x.method+":"+proof.reference));
  const previous=await tx.get(claim);
  if(previous.exists)fail("POS_PAYMENT_PROOF_ALREADY_USED");
  let table=null;
  if(x.tableId){
   table=await tx.get(r.tenant.collection("tables").doc(x.tableId));
   if(!table.exists||table.data().quickOrderPaymentId!==x.orderId||table.data().walkInOrderId!==x.orderId||table.data().orderToken)fail("POS_PAYMENT_TABLE_REVIEW");
  }
  const date=queueDate(now),counter=r.tenant.collection("counters").doc("order_queue_"+date.replaceAll("-",""));
  const count=await tx.get(counter),n=Number(count.data()?.current||0)+1;
  if(!Number.isSafeInteger(n)||n<1)fail("POS_PAYMENT_QUEUE_INVALID");
  const queueNo="Q"+String(n).padStart(3,"0"),stamp=new Date(now).toISOString(),p=x.priced;
  const item={id:x.orderId,billNo:x.billNo,tenantId:x.tenantId,shopId:x.tenantId,orderType:"walkin",orderSource:"cashier_walkin",
   serviceType:p.serviceType,tableCode:p.tableCode,tableName:x.tableName,items:p.items,totalAmount:x.amountSatang/100,subtotalAmount:x.amountSatang/100,
   note:p.note,createdBy:x.uid,queueNo,queueSequence:n,queueDate:date,status:"pending",paymentStatus:"paid",paymentTiming:"before",
   paymentMethod:x.method,paidAt:stamp,paymentReceivedAt:stamp,cashReceived:null,changeAmount:0,
   ...(x.method==="stripe_connect"?{stripeEnvironment:"test",stripePaymentVerified:true,stripePaymentIntentId:proof.reference}:
    {cashierManualBankReceiptAttested:true,bankManualReview:{status:"reconciled",reviewedBy:proof.uid,reviewedAtUTC:stamp,source:"cashier_confirmed_bank_receipt"}}),
   createdAt:FieldValue.serverTimestamp(),createdAtText:stamp,updatedAt:FieldValue.serverTimestamp()};
  tx.create(claim,{tenantId:x.tenantId,orderId:x.orderId,method:x.method,reference:proof.reference,createdAt:FieldValue.serverTimestamp()});
  tx.set(counter,{tenantId:x.tenantId,shopId:x.tenantId,counterType:"order_queue",dateKey:date,current:n,lastQueueNo:queueNo,updatedAt:FieldValue.serverTimestamp()},{merge:true});
  tx.create(r.order,item);
  tx.update(r.draft,{state:"paid",terminalVerified:true,reconciliationRequired:false,settledAt:FieldValue.serverTimestamp()});
  if(table)tx.update(table.ref,{quickOrderPaymentId:FieldValue.delete(),walkInQueueNo:queueNo,updatedAt:FieldValue.serverTimestamp()});
  return {...item,createdAt:stamp,updatedAt:stamp};
 });
}
async function closeUnpaid(db,d,proof){
 const r=refs(db,d.tenantId,d.displayId,d.orderId);
 return db.runTransaction(async tx=>{
  const [draft,reg,order]=await tx.getAll(r.draft,r.register,r.order),x=draft.data();
  if(!x||x.tenantId!==d.tenantId||x.displayId!==d.displayId||reg.data()?.orderId!==x.orderId||order.exists||!LOCKED.has(x.state)||
   !proof||proof.verified!==true||proof.method!==x.method||!["expired","failed","cancelled"].includes(proof.state)||
   x.method!=="stripe_connect"||proof.accountId!==x.accountId||proof.paymentId!==x.paymentId||
   (proof.noSessionVerified===true?x.state!=="reserved"||Boolean(x.sessionId)||Date.now()-x.reservedAtMs<10*60000:!x.sessionId||proof.sessionId!==x.sessionId))fail("POS_PAYMENT_RECONCILIATION_REQUIRED");
  let table=null;
  if(x.tableId)table=await tx.get(r.tenant.collection("tables").doc(x.tableId));
  if(table?.exists&&table.data().quickOrderPaymentId===x.orderId&&table.data().walkInOrderId===x.orderId)tx.update(table.ref,tableRelease());
  tx.update(r.draft,{state:proof.state,terminalVerified:true,reconciliationRequired:false,closedAt:FieldValue.serverTimestamp()});
  return true;
 });
}
// Expiry is not evidence that no transfer occurred. Only a cashier's
// explicit bank-account check can close an unmatched expired draft.
async function closePromptPayUnpaid(db,ctx,displayId,orderId,{now=Date.now()}={}){
 const r=refs(db,ctx.tenantId,displayId,orderId);
 return db.runTransaction(async tx=>{
  const [reg,draft,order]=await tx.getAll(r.register,r.draft,r.order),d=draft.data();
  if(!d||d.tenantId!==ctx.tenantId||d.displayId!==displayId||d.orderId!==orderId||
   reg.data()?.orderId!==orderId||order.exists||d.method!=="promptpay"||
   d.state!=="awaiting"||d.noticeId||d.reconciliationRequired||now<d.expiresAtMs+60000)
   fail("POS_PAYMENT_RECONCILIATION_REQUIRED");
  let table=null;
  if(d.tableId)table=await tx.get(r.tenant.collection("tables").doc(d.tableId));
  if(table&&(!table.exists||table.data().quickOrderPaymentId!==orderId||table.data().walkInOrderId!==orderId))fail("POS_PAYMENT_TABLE_REVIEW");
  if(table)tx.update(table.ref,tableRelease());
  tx.update(r.draft,{state:"expired",terminalVerified:true,closedAt:FieldValue.serverTimestamp(),closedBy:ctx.uid,unpaidBankAccountAttested:true});
  return true;
 });
}
// A printer request is claimed once across cashiers/tabs, not proof that
// physical printing succeeded. A manual reprint remains available.
async function claimAutoPrint(db,ctx,displayId,orderId){
 const r=refs(db,ctx.tenantId,displayId,orderId);
 return db.runTransaction(async tx=>{
  const [reg,draft,order]=await tx.getAll(r.register,r.draft,r.order),d=draft.data();
  if(!d||d.tenantId!==ctx.tenantId||d.displayId!==displayId||d.orderId!==orderId||
   reg.data()?.orderId!==orderId||d.method!=="promptpay"||d.state!=="paid"||
   d.terminalVerified!==true||order.data()?.paymentStatus!=="paid")fail("POS_PAYMENT_RECONCILIATION_REQUIRED");
  if(d.autoPrintClaimedAt)return false;
  tx.update(r.draft,{autoPrintClaimedAt:FieldValue.serverTimestamp(),autoPrintClaimedBy:ctx.uid});
  return true;
 });
}
async function acknowledge(db,ctx,displayId,orderId){
 const r=refs(db,ctx.tenantId,displayId,orderId);
 return db.runTransaction(async tx=>{
  const [reg,draft,order]=await tx.getAll(r.register,r.draft,r.order),d=draft.data();
  if(!d||d.tenantId!==ctx.tenantId||d.displayId!==displayId||d.orderId!==orderId||!P.mayReplace(d)||
   (d.state==="paid"&&order.data()?.paymentStatus!=="paid"))fail("POS_PAYMENT_RECONCILIATION_REQUIRED");
  if(reg.data()?.orderId===orderId)tx.update(r.register,{orderId:"",updatedAt:FieldValue.serverTimestamp()});
  return true;
 });
}
module.exports={eligible,context,refs,reserve,current,finishPaid,closeUnpaid,closePromptPayUnpaid,claimAutoPrint,acknowledge,tableFree,requestedSignature,queueDate};
