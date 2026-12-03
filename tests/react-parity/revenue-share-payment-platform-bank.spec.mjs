import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const report = fs.readFileSync("react-app/src/pages/RevenueShareReportPage.jsx", "utf8");
const platform = fs.readFileSync("react-app/src/pages/PlatformPage.jsx", "utf8");
const component = fs.readFileSync("react-app/src/components/PlatformReceiverBankSelect.jsx", "utf8");
const locale = JSON.parse(fs.readFileSync("react-app/src/i18n/parity-translations.json", "utf8"));

test("Zero and nonzero report balances cannot initiate retired slip-only payment", () => {
  assert.match(report, /const noAmountDue = reportConfirmed && !loading && billingSummaryReady && paymentSharePayable <= 0/);
  assert.match(report, /const canSubmit = false/);
  assert.match(report, /id="platformAmountDue"/);
  assert.match(report, /id="paymentAmountDue"/);
  assert.match(report, /data-platform-payment-rails/);
  assert.doesNotMatch(report, /id="submitRevenueShareSlip"/);
  assert.match(report, /paymentUnavailableMessage \? <div/);
});
test("Platform receiver selection uses a paginated, keyboard accessible searchable combobox", () => {
  assert.match(platform, /<PlatformReceiverBankSelect/);
  assert.match(platform, /id="platformReceiptReceiverAccountType"/);
  assert.match(platform, /onChange=\{accountType => setSlip\(current=>/);
  assert.doesNotMatch(platform, /<select[^>]+id="platformReceiptReceiverAccountType"/);
  assert.match(component, /RECEIVER_BANK_PAGE_SIZE = 12/);
  assert.match(component, /role="combobox"/);
  assert.match(component, /role="listbox"/);
  assert.match(component, /role="option"/);
  assert.match(component, /event\.key === "Escape"/);
  assert.match(component, /event\.key === "ArrowDown"/);
  assert.match(component, /event\.key === "Enter"/);
  assert.match(component, /onScroll=\{onListScroll\}/);
  assert.match(component, /onClick=\{loadMore\}/);
  assert.match(component, /onChange\(bankCode\)/);
});

test("Zero-payment and bank paging messages exist in TH EN MY LO KM", () => {
  for (const language of ["th", "en", "my", "lo", "km"]) {
    const pay = locale[language].revenue_share_report.payment.no_amount_due;
    const more = locale[language].platform.slip_verification.receiver_load_more;
    assert.ok(typeof pay === "string" && pay.length > 20, language);
    assert.ok(typeof more === "string" && more.length > 3, language);
    const banks = locale[language].platform.slip_verification.receiver_account_types;
    assert.equal(Object.keys(banks).length, 35, language);
    assert.ok(Object.prototype.hasOwnProperty.call(banks, "01014"), language);
    assert.ok(Object.prototype.hasOwnProperty.call(banks, ""), language);
  }
});

test("Platform React does not restore jQuery/Select2 and existing credential saver stays unchanged", () => {
  assert.ok(!platform.includes("window.jQuery"));
  assert.ok(!platform.includes("select2"));
  assert.match(platform, /Object\.fromEntries\(/);
  assert.match(platform, /receiver_account_types/);
  assert.match(platform, /savePlatformReceiptReceiver\(/);
  assert.doesNotMatch(platform, /savePlatformSlipVerification\(/);
  assert.match(platform, /dynamicLabel="ธนาคารผู้รับเงิน"/);
});
