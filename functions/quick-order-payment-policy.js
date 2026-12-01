"use strict";
// Restaurant Quick Order only. This is a domain policy, not a callable,
// provider integration or permission to mark an order paid.
const crypto=require("node:crypto");
const qr=require("./payment-companion-qr-policy");
const METHODS=new Set(["promptpay","stripe_connect"]);
const DISPLAY=/^quick-order-[A-Za-z0-9_-]{1,128}$/;
const ID=/^[A-Za-z0-9_-]{8,128}$/;
const reject=code=>{throw Error(code);};
function selectedMethod(store){
 const method=store?.quickOrderElectronicPaymentMethod;
 return METHODS.has(method)?method:"";
}
function priceCounterOrder(request,menuRows,store){
 if(!request||!DISPLAY.test(request.displayId||"")||!ID.test(request.id||"")||
 !["dine_in","takeaway"].includes(request.serviceType)||!METHODS.has(request.paymentMethod)||
 request.paymentMethod!==selectedMethod(store)||!Array.isArray(request.items)||!request.items.length||request.items.length>100)
  reject("POS_PAYMENT_REQUEST_INVALID");
 if(request.serviceType==="takeaway"&&request.tableCode)reject("POS_PAYMENT_TABLE_INVALID");
 let amount=0;
 const items=request.items.map(item=>{
  if(!ID.test(item?.menuId||"")||!Number.isInteger(item.qty)||item.qty<1||item.qty>999||
    Object.keys(item).some(k=>!["menuId","qty","note"].includes(k)))reject("POS_PAYMENT_ITEM_INVALID");
  const row=menuRows.get(item.menuId);
  if(!row||row.active===false||row.isActive===false||row.is_active===false||row.hidden===true)reject("POS_PAYMENT_MENU_UNAVAILABLE");
  const unit=Number(row.price);
  if(!Number.isFinite(unit)||unit<0||Math.abs(unit*100-Math.round(unit*100))>1e-7)reject("POS_PAYMENT_PRICE_INVALID");
  amount+=Math.round(unit*100)*item.qty;
  if(!Number.isSafeInteger(amount)||amount>100000000)reject("POS_PAYMENT_AMOUNT_INVALID");
  return {menuId:item.menuId,name:String(row.name||"").slice(0,240),price:unit,qty:item.qty,note:String(item.note||"").slice(0,300),cancelled:false};
 });
 if(amount<=0)reject("POS_PAYMENT_AMOUNT_INVALID");
 return {items,amountSatang:amount,totalAmount:amount/100,serviceType:request.serviceType,tableCode:String(request.tableCode||"").trim().slice(0,120),note:String(request.note||"").trim().slice(0,500),paymentMethod:request.paymentMethod};
}
function promptPayReceiver(store){
 const recipientId=qr.payee(store),recipientName=String(store.promptPayName||store.promptPayAccountName||"").trim();
 if(!recipientName)reject("POS_PAYMENT_RECEIVER_UNCONFIRMED");
 return {recipientId,recipientName,revision:crypto.createHash("sha256").update(JSON.stringify([recipientId,recipientName,String(store.bankName||""),String(store.bankAccountNumber||"")])).digest("hex")};
}
function paymentPresentation(d,scope,now=Date.now()){
 if(!d||d.tenantId!==scope.tenantId||d.displayId!==scope.displayId||!DISPLAY.test(d.displayId)||
 !ID.test(d.orderId||"")||!METHODS.has(d.method)||!Number.isSafeInteger(d.amountSatang)||d.amountSatang<=0||
 !["reserved","awaiting","checkout_open","observed","review","paid","expired","failed","cancelled"].includes(d.state))return null;
 const expired=Number.isFinite(d.expiresAtMs)&&now>=d.expiresAtMs;
 // No QR in a paid, observed, expired or otherwise uncertain state. The
 // countdown is a display window, never proof a bank transfer did not occur.
 const payable=!expired&&!d.reconciliationRequired&&(
 (d.method==="promptpay"&&d.state==="awaiting"&&scope.receiverRevision&&scope.receiverRevision===d.receiverRevision)||
 (d.method==="stripe_connect"&&d.state==="checkout_open"&&d.environment==="test"&&scope.stripeReady===true));
 return {billNo:d.billNo,orderId:d.orderId,method:d.method,amount:d.amountSatang/100,
 state:d.state==="paid"?"paid":expired&&["awaiting","checkout_open"].includes(d.state)?"review":d.state,
 payable:Boolean(payable),expiresAtMs:d.expiresAtMs||0};
}
function mayReplace(d){
 // A timer alone does not release a payment lock; the provider/cashier
 // reconciliation path must record a terminal decision independently.
 return !d||(["paid","failed","expired","cancelled"].includes(d.state)&&d.reconciliationRequired!==true&&d.terminalVerified===true);
}
module.exports={selectedMethod,priceCounterOrder,promptPayReceiver,paymentPresentation,mayReplace};
