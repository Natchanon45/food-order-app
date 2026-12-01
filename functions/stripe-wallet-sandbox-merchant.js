"use strict";
// Merchant billing data is sourced only from the authorized tenant, not the
// browser or a delivery customer. The reservation freezes the request fields
// so an uncertain Stripe response can be retried without changing its body.
function merchantProfile(tenant,store){
 const text=(v,max)=>typeof v==="string"?Array.from(v.trim()).slice(0,max).join(""):"";
 const email=text(tenant?.ownerEmail,254);
 const name=text(tenant?.ownerDisplayName,140);
 let phone=text(store?.shopPhone??tenant?.shopPhone,30).replace(/[ ()-]/g,"");
 if(/^0[0-9]{8,9}$/.test(phone))phone="+66"+phone.slice(1);
 if(!/^\+?[0-9]{8,15}$/.test(phone))phone="";
 const address=text(store?.shopAddress??tenant?.shopAddress,300);
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||!phone||!address)
  throw Error("SANDBOX_MERCHANT_PROFILE_INCOMPLETE");
 return {email,name,phone,address};
}
// Port of LUKKAJA walletStripeParseThaiBillingAddress. Keep the
// subdistrict with house/street; never guess a missing administrative area.
function parseThaiBillingAddress(raw){
 let rest=typeof raw==="string"?raw.trim().replace(/\s+/gu," "):"";
 if(!rest||Array.from(rest).length>500)return null;
 const take=re=>{
  const match=rest.match(re);
  if(!match)return "";
  rest=rest.replace(match[0]," ").trim();
  return match[1];
 };
 const postal_code=take(/(?:^|\s)([0-9]{5})(?:\s|$)/u);
 let state=take(/(?:จังหวัด|จ\.)\s*([^\s,]+)/u);
 if(!state&&rest.includes("กรุงเทพมหานคร")){
  state="กรุงเทพมหานคร";rest=rest.replace(state," ").trim();
 }
 const city=take(/(?:อำเภอ|อ\.|เขต)\s*([^\s,]+)/u);
 const line1=rest.trim().replace(/\s+/gu," ");
 return line1&&city&&state&&postal_code?{line1,city,state,postal_code,country:"TH"}:null;
}
function billingAddress(attempt){
 const raw=attempt.merchantProfile.address;
 // Preserve v2 request bodies byte-for-byte for old in-flight retries.
 return attempt.checkoutRequestVersion==="endive-merchant-v3"?
  (parseThaiBillingAddress(raw)||{line1:raw,country:"TH"}):
  {line1:raw,country:"TH"};
}
function customerForm(attempt){
 const p=attempt.merchantProfile;
 if(!p||!p.email||!p.name||!p.phone||!p.address)throw Error("SANDBOX_MERCHANT_PROFILE_INCOMPLETE");
 const form=new URLSearchParams({email:p.email,name:p.name,phone:p.phone,
  description:Array.from(p.name+" · "+p.address).slice(0,500).join(""),
  "metadata[tenantId]":attempt.tenantId,"metadata[referenceId]":attempt.referenceId,
  "metadata[purpose]":"penguin_lalamove_wallet_sandbox"});
 for(const [field,value] of Object.entries(billingAddress(attempt)))form.set("address["+field+"]",value);
 return form;
}
function customerMatches(customer,attempt){
 const p=attempt.merchantProfile;
 return /^cus_[A-Za-z0-9]{8,240}$/.test(customer?.id||"")&&customer.livemode===false&&
  customer.email===p.email&&customer.name===p.name&&customer.phone===p.phone&&
  Object.entries(billingAddress(attempt)).every(([field,value])=>customer.address?.[field]===value)&&
  customer.metadata?.tenantId===attempt.tenantId&&customer.metadata?.referenceId===attempt.referenceId&&
  customer.metadata?.purpose==="penguin_lalamove_wallet_sandbox";
}
function applyMerchant(form,attempt,customer){
 if(!customerMatches(customer,attempt))throw Error("SANDBOX_MERCHANT_CUSTOMER_MISMATCH");
 form.set("customer",customer.id);
 form.set("billing_address_collection","required");
 form.set("phone_number_collection[enabled]","true");
 form.set("customer_update[address]","auto");
 form.set("payment_intent_data[description]",Array.from(attempt.merchantProfile.name+" · "+attempt.merchantProfile.address).slice(0,500).join(""));
}
module.exports={merchantProfile,parseThaiBillingAddress,billingAddress,customerForm,customerMatches,applyMerchant};
