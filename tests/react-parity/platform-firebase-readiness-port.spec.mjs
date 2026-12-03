import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("react-app/src/pages/PlatformPage.jsx", "utf8");
const firebaseAdapters = readFileSync("react-app/src/data/platformSettingsService.js", "utf8");
const branding = readFileSync("react-app/src/data/platformBrandingService.js", "utf8");
const backend = readFileSync("functions/platform-settings.js", "utf8");

const cases = [
  { name: "branding", flag: "brandingReadReady", error: "brandingLoadError",
    load: "loadPlatformBranding", actions: ["saveBranding"] },
  { name: "google", flag: "googleReadReady", error: "googleLoadError",
    load: "loadPlatformGoogleApis", actions: ["saveGoogle"] },
  { name: "receiver", flag: "slipReadReady", error: "slipLoadError",
    load: "loadPlatformReceiptReceiver", actions: ["saveReceiptReceiver"] },
  { name: "lalamove", flag: "lalamoveReadReady", error: "lalamoveLoadError",
    load: "loadPlatformLalamove", actions: ["saveLalamove", "testLalamove", "registerLalamoveWebhook"] },
];

test("source-equivalent platform readiness tracks successful authenticated Firebase reads, not Go storageReady", () => {
  for (const spec of cases) {
    const setter = "set" + spec.flag[0].toUpperCase() + spec.flag.slice(1);
    const errorSetter = "set" + spec.error[0].toUpperCase() + spec.error.slice(1);
    assert.ok(page.includes(`const [${spec.flag}, ${setter}] = useState(false);`), spec.name);
    assert.ok(page.includes(`${setter}(false);\n    boundedPlatformRead(${spec.load}())`), spec.name + " load");
    assert.ok(page.includes(`${setter}(true);`), spec.name + " ready");
    assert.ok(page.includes(`${errorSetter}(true);`), spec.name + " error");
    assert.ok(page.includes(`!${spec.flag}`), spec.name + " guard");
  }
  assert.doesNotMatch(page, /slip\.storageReady/);
  assert.match(page, /PLATFORM_GOOGLE_READ_INVALID/);
  assert.match(page, /PLATFORM_BRANDING_READ_INVALID/);
  assert.match(page, /PLATFORM_SLIP_READ_INVALID/);
  assert.match(page, /PLATFORM_LALAMOVE_READ_INVALID/);
  assert.doesNotMatch(page, /platformSlipVerificationForm|platformSlip2GoApiUrl|testPlatformSlip2GoButton/);
  assert.match(page, /anchorId="platformReceiverSettings"/);
});

test("platform save/test/event actions fail closed on stale reads and wrong roles", () => {
  for (const spec of cases) {
    for (const action of spec.actions) {
      const start = page.indexOf(`const ${action} = async `);
      assert.ok(start > 0, action);
      const stop = page.indexOf("\n  };", start);
      assert.ok(stop > start, action);
      const body = page.slice(start, stop);
      assert.ok(body.includes('authState.status !== "ready"'), action);
      assert.ok(body.includes('profile?.role !== "super_admin"'), action);
      assert.ok(body.includes(spec.error), action);
      assert.ok(body.includes(`!${spec.flag}`), action);
    }
  }
  assert.match(page, /registerLalamoveWebhook = async/);
  assert.match(page, /lalamoveWebhookBusy \|\| lalamoveLoadError \|\| !lalamoveReadReady/);
  assert.match(page, /if \(authState.status === "error"\) return <main role="alert"/);
});

test("all Firebase settings forms and secret controls are disabled until a successful read", () => {
  const forms = ["platformBrandingForm", "platformGoogleApiForm", "platformReceiptRecipientForm", "platformLalamoveForm"];
  for (const form of forms) assert.ok(page.includes(`id="${form}"`), form);
  for (const spec of cases) {
    assert.match(page, new RegExp(`disabled=\\{[^}]*${spec.error} \\|\\| !${spec.flag}(?: \\|\\| receiverUnconfirmed)?\\}`));
  }
  for (const id of [
    "savePlatformBrandingButton", "savePlatformGoogleApiButton",
    "savePlatformReceiptRecipientButton",
    "savePlatformLalamoveButton", "testPlatformLalamoveButton", "registerPlatformLalamoveWebhookButton"
  ]) assert.ok(page.includes(`id="${id}"`), id);
  // A feature hidden by prior owner request must remain hidden.
  assert.doesNotMatch(page, /to="\/platform\/hybrid-invoices"/);
  assert.match(page, /platform-tenant-notification-card/);
  assert.match(page, /<PlatformReceiverBankSelect/);
});

test("Firebase callable boundary and server-side super_admin authorization remain unchanged", () => {
  for (const name of [
    "getPlatformGoogleApis", "updatePlatformGoogleApis",
    "getPlatformLalamove", "testPlatformLalamove"
  ]) assert.ok(firebaseAdapters.includes(name), name);
  // The retired slip callables are no longer active client adapters.
  assert.doesNotMatch(firebaseAdapters,/getPlatformSlipVerification|updatePlatformSlipVerification/);
  const receiver=readFileSync("react-app/src/data/platformReceiptReceiver.js","utf8");
  assert.match(receiver,/getPlatformReceiptReceiver/);
  assert.match(receiver,/updatePlatformReceiptReceiver/);
  assert.match(backend,/exports.getPlatformSlipVerification = retiredSlip.getPlatformSlipVerification/);
  assert.match(branding, /getPlatformBranding/);
  assert.match(branding, /updatePlatformBranding/);
  assert.match(backend, /exports\.getPlatformLalamove = onCall\(LALAMOVE_ADMIN_OPTIONS, async request => \{\s+await assertSuperAdmin\(request\.auth\)/);
  for (const name of ["getPlatformBranding", "getPlatformGoogleApis"]) {
    assert.match(backend, new RegExp(`exports\\.${name} = onCall\\(\\{ region: REGION \\}, async request => \\{\\s+await assertSuperAdmin\\(request\\.auth\\)`));
  }
});
