// Keep the saved preference separate from Delivery and Retail POS.
// A preference is not an activated payment rail.
export function quickOrderPaymentPreference(settings){
 const value=settings?.quickOrderElectronicPaymentMethod;
 return value==="promptpay"||value==="stripe_connect"?value:"";
}
