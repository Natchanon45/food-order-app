import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {displaySnapshotAvailable, displaySnapshotMatchesScope, displayPayment, displayPaymentPayload} from "../../react-app/src/data/customerDisplayPresentation.mjs";
const read=p=>readFileSync("react-app/src/"+p,"utf8");
test("POS and Quick Order display remount on authenticated identity and route change",()=>{
 const app=read("app/App.jsx");
 assert.match(app,/function PosSessionScope/);
 assert.match(app,/auth.user\?\.uid/);
 assert.match(app,/tenant\?\.id/);
 assert.match(app,/<PosScopeFragment key=\{key\}>/);
 assert.match(app,/pathname!=="\/cashier\/customer-display"/);
});
test("POS reads fail closed and QR generated locally",()=>{
 const pos=read("pages/PosPage.jsx");
 assert.match(pos,/if\(readError\)return <PageReadyOverlay error/);
 assert.match(pos,/qrImageUrl: qrDataUrl\(payload/);
 assert.doesNotMatch(pos,/api\.qrserver\.com/);
 assert.match(pos,/readError \|\| loading/);
});
test("display read failure clears data; only paid state displays thanks",()=>{
 const page=read("pages/PosCustomerDisplayPage.jsx");
 assert.match(page,/setSnapshot\(null\);setWatchError\(true\)/);
 assert.match(page,/hidden=\{snapshot\?\.status !== "paid"\}/);
});
test("receipt and tax print cannot finish after route unmount",()=>{
 for(const file of ["PosReceiptPage","PosTaxInvoicePage"])assert.match(read("pages/"+file+".jsx"),/if\(!mounted.current\)return/);
 assert.doesNotMatch(read("pages/PosTaxInvoicePage.jsx"),/NavigAte/);
});
test("POS sales no browser finance cache and backup restore stays locked",()=>{
 assert.doesNotMatch(read("pages/PosSalesPage.jsx"),/localStorage/);
 const backup=read("pages/PosBackupPage.jsx");
 assert.match(backup,/data.tenantId!==tenant.id/);
 assert.doesNotMatch(backup,/restoreRetailPosBackup\(/);
 assert.match(backup,/id="restoreBackupBtn"[^>]+disabled/);
});

test("Customer display requires confirmed server snapshot metadata",()=>{
 assert.equal(displaySnapshotAvailable({fromCache:false,hasPendingWrites:false}),true);
 for(const metadata of [null,{}, {fromCache:true,hasPendingWrites:false},
   {fromCache:false,hasPendingWrites:true}])assert.equal(displaySnapshotAvailable(metadata),false);
 const page=read("pages/PosCustomerDisplayPage.jsx"),adapter=read("data/operationalData.js");
 assert.match(adapter,/includeMetadataChanges: true/);
 assert.match(page,/setSnapshot\(available && matches \? value : null\)/);
 assert.match(page,/watchError \|\| cached \|\| !online/);
 assert.match(page,/addEventListener\("offline",offline\)/);
 assert.match(page,/addEventListener\("online",reconnect\)/);
 assert.match(page,/timeZone:"Asia\/Bangkok"/);
});
test("Customer display never shows QR from empty, paid, mismatched or foreign bill",()=>{
 const payment={method:"promptpay",tenantId:"t1",displayId:"register1",amount:99,payload:"synthetic-display-fixture"};
 const row={status:"editing",tenantId:"t1",displayId:"register1",items:[{id:"item1"}],total:99,paymentQr:payment};
 assert.equal(displayPayment(row,"t1","register1"),payment);
 assert.equal(displayPaymentPayload(payment),payment.payload);
 for(const patch of [{status:"paid"},{status:"idle"},{status:"cancelled"},{items:[]},{total:0},{total:101},
   {tenantId:"foreign"},{displayId:"another"},{paymentQr:{...payment,tenantId:"foreign"}},
   {paymentQr:{...payment,displayId:"another"}},{paymentQr:{...payment,method:"cash"}},
   {paymentQr:{...payment,amount:"99"}}])
  assert.equal(displayPayment({...row,...patch},"t1","register1"),null);
 assert.equal(displayPaymentPayload({...payment,error:"setup"}),"");
 assert.equal(displayPaymentPayload({...payment,payload:undefined,qrImageUrl:"https://example.test/old.png"}),"");
 const page=read("pages/PosCustomerDisplayPage.jsx");
 const component=read("components/PosCustomerDisplayPayment.jsx");
 assert.match(page,/<PosCustomerDisplayPayment snapshot=\{snapshot\}/);
 assert.doesNotMatch(component,/setPaymentQrSrc|payment\?\.qrImageUrl/);
 assert.match(component,/key=\{paymentQrSrc\} id="paymentQrImage"/);
 assert.match(component,/qrDataUrl\(payload,/);
});
test("Retail display QR is derived from a nonempty cart and current dialog state",()=>{
 const page=read("pages/PosPage.jsx");
 assert.match(page,/hasItems && totals.total > 0 && paymentMethod === "promptpay" && paymentDialogOpen/);
 assert.match(page,/paymentMethod, paymentDialogOpen,/);
 assert.match(page,/onClose=\{\(\)=>setPaymentDialogOpen\(false\)\}/);
 assert.match(page,/setPaymentDialogOpen\(Boolean\(paymentDialogRef.current\?\.open\)\)/);
});

test("Customer display clears entire row if its stored tenant or display scope is wrong",()=>{
 assert.equal(displaySnapshotMatchesScope(null,"t1","d1"),true);
 assert.equal(displaySnapshotMatchesScope({tenantId:"t1",displayId:"d1"},"t1","d1"),true);
 for(const value of [undefined,{}, {tenantId:"other",displayId:"d1"},{tenantId:"t1",displayId:"other"}])
  assert.equal(displaySnapshotMatchesScope(value,"t1","d1"),false);
 const page=read("pages/PosCustomerDisplayPage.jsx");
 assert.match(page,/displaySnapshotMatchesScope\(value,tenant.id,displayId\)/);
 assert.match(page,/setWatchError\(available && !matches\)/);
});

test("Retail POS display link preserves separate register and display IDs",()=>{
 const page=read("pages/PosPage.jsx");
 assert.ok(page.includes('&registerId=${encodeURIComponent(displayConfig.registerId)}'));
 const display=read("pages/PosCustomerDisplayPage.jsx");
 assert.ok(display.includes('url.searchParams.set("registerId", registerId)'));
 assert.ok(display.includes('url.searchParams.set("displayId", displayId)'));
});
