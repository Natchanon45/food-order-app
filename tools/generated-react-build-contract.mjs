import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

function walkIndexEntries(dir, rows = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkIndexEntries(full, rows);
    else if (entry.name === "index.html") rows.push(full);
  }
  return rows;
}

function currentReactBuild() {
  const release = read("react-app/src/config/release.js");
  const match = release.match(/build:\s*"([^"]+)"/);
  assert(match, "Unable to read React release build");
  return match[1];
}

function bundleFromEntry(relativeEntry) {
  const html = read(relativeEntry);
  const match = html.match(/src="(\/react\/assets\/index-[^"]+\.js)"/);
  assert(match, `React bundle reference missing from ${relativeEntry}`);
  const relativeBundle = match[1].replace(/^\//, "");
  const fullPath = path.join(root, "public", relativeBundle.replace(/^react\//, "react/"));
  assert(fs.existsSync(fullPath), `Referenced React bundle does not exist: ${match[1]}`);
  return {
    ref: match[1],
    source: fs.readFileSync(fullPath, "utf8"),
  };
}


function verifyParityCssImports() {
  const localOrigin = "https://hosting-build.invalid";
  let checked = 0;
  for (const [label, parityRoot] of [
    ["source", "react-app/public/parity/css"],
    ["generated", "public/react/parity/css"],
  ]) {
    for (const file of fs.readdirSync(path.join(root, parityRoot)).filter(name => name.endsWith(".css"))) {
      const css = read(path.posix.join(parityRoot, file)).replace(/\/\*[\s\S]*?\*\//g, "");
      const imports = css.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s);]+))/gi);
      for (const match of imports) {
        const ref = match[1] || match[2] || match[3];
        const url = new URL(ref, localOrigin + "/react/parity/css/" + file);
        if (url.origin !== localOrigin) continue;
        const pathname = decodeURIComponent(url.pathname);
        const relative = label === "source" && pathname.startsWith("/react/")
          ? "react-app/public/" + pathname.slice("/react/".length)
          : "public" + pathname;
        const target = path.join(root, relative);
        assert(fs.existsSync(target) && fs.statSync(target).isFile(),
          "Missing local CSS import (" + label + "): " + file + " -> " + ref + " (" + relative + ")");
        checked += 1;
      }
    }
  }
  console.log("Local parity CSS imports: PASS (" + checked + " references)");
}
verifyParityCssImports();


function verifyReportOnlyInlineScripts() {
  const config = JSON.parse(read("firebase.json"));
  const baseline = config.hosting.headers.find(rule => rule.source === "**");
  const candidate = baseline.headers.find(header => header.key === "Content-Security-Policy-Report-Only")?.value;
  assert(candidate, "Missing CSP Report-Only candidate");
  const scriptDirective = candidate.split(";").find(value => value.trim().startsWith("script-src "));
  assert(scriptDirective && !scriptDirective.includes("'unsafe-inline'") && !scriptDirective.includes("'unsafe-eval'"), "CSP candidate must not permit arbitrary inline scripts or eval");
  for (const file of walkIndexEntries(path.join(root, "public"))) {
    const html = fs.readFileSync(file, "utf8");
    for (const match of html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      const hash = createHash("sha256").update(match[1].replace(/\r\n?/g, "\n")).digest("base64");
      assert(scriptDirective.includes("'sha256-" + hash + "'"), "CSP Report-Only inline script hash missing: " + path.relative(root, file));
    }
  }
  console.log("CSP Report-Only inline script hashes: PASS");
}
verifyReportOnlyInlineScripts();

const build = currentReactBuild();
const reactIndex = read("public/react/index.html");
const toastPolicyPath = path.join(root, "public/react/parity/css/toast-global-policy.css");
assert(reactIndex.includes("/react/parity/css/toast-global-policy.css"), "Generated React shell must load the global Toast presentation policy");
assert(fs.existsSync(toastPolicyPath), "Generated React Toast presentation policy file is missing");
const generatedToastPolicy = fs.readFileSync(toastPolicyPath, "utf8");
assert(generatedToastPolicy.includes("top: 75vh !important;") && generatedToastPolicy.includes("color: #22c55e !important;") && generatedToastPolicy.includes("color: #ef4444 !important;"), "Generated React Toast policy is missing the 75vh/green-success/red-error rules");
const receipt = bundleFromEntry("public/cashier/receipt/index.html");
const posSale = bundleFromEntry("public/pos/index.html");
const posSalesHistory = bundleFromEntry("public/pos/sales/index.html");
const posTaxInvoicesHistory = bundleFromEntry("public/pos/tax-invoices/index.html");
const posReturns = bundleFromEntry("public/pos/returns/index.html");
const posShifts = bundleFromEntry("public/pos/shifts/index.html");
const posProducts = bundleFromEntry("public/pos/products/index.html");
const posStockMovements = bundleFromEntry("public/pos/stock-movements/index.html");
const posStockCounts = bundleFromEntry("public/pos/stock-counts/index.html");

const canonicalIndexEntries = walkIndexEntries(path.join(root, "public"))
  .filter(file => file !== path.join(root, "public", "react", "index.html"))
  .map(file => path.relative(root, file).split(path.sep).join("/"));
for (const entry of canonicalIndexEntries) {
  const generated = bundleFromEntry(entry);
  assert.equal(generated.ref, receipt.ref, `Canonical entrypoint must use the current React bundle: ${entry}`);
}

assert(
  receipt.source.includes(build),
  `Generated React bundle ${receipt.ref} is stale: expected release Build ${build}`
);
assert(receipt.source.includes("PENGUIN"), `Generated React bundle ${receipt.ref} is missing the PENGUIN visible brand`);
assert.equal(posSale.ref, receipt.ref, "Canonical /pos root must use the current React bundle");
assert.equal(posSalesHistory.ref, receipt.ref, "Canonical /pos/sales must use the current React bundle");
assert.equal(posTaxInvoicesHistory.ref, receipt.ref, "Canonical /pos/tax-invoices must use the current React bundle");
assert.equal(posReturns.ref, receipt.ref, "Canonical /pos/returns must use the current React bundle");
assert.equal(posShifts.ref, receipt.ref, "Canonical /pos/shifts must use the current React bundle");
assert.equal(posProducts.ref, receipt.ref, "Canonical /pos/products must use the current React bundle");
assert.equal(posStockMovements.ref, receipt.ref, "Canonical /pos/stock-movements must use the current React bundle");
assert.equal(posStockCounts.ref, receipt.ref, "Canonical /pos/stock-counts must use the current React bundle");
assert(posSale.source.includes("pos.sale"), "Canonical /pos generated bundle is missing the Retail POS sale route");
assert(posSalesHistory.source.includes("pos.sales"), "Canonical /pos/sales generated bundle is missing the Retail POS sales-history route");
assert(posTaxInvoicesHistory.source.includes("pos.tax_invoices"), "Canonical /pos/tax-invoices generated bundle is missing the Retail POS tax-invoice-history route");
assert(posReturns.source.includes("pos.returns"), "Canonical /pos/returns generated bundle is missing the Retail POS returns route");
assert(posShifts.source.includes("pos.shifts"), "Canonical /pos/shifts generated bundle is missing the Retail POS shifts route");
assert(posProducts.source.includes("pos.products"), "Canonical /pos/products generated bundle is missing the Retail POS products route");
assert(posStockMovements.source.includes("pos.stock_movements"), "Canonical /pos/stock-movements generated bundle is missing the Retail POS stock-movements route");
assert(posStockCounts.source.includes("pos.stock_counts"), "Canonical /pos/stock-counts generated bundle is missing the Retail POS stock-counts route");

const backIndex = receipt.source.indexOf("cashier_documents.receipt.back");
assert(backIndex >= 0, "Cashier Receipt back label missing from generated bundle");
const backWindow = receipt.source.slice(Math.max(0, backIndex - 1400), backIndex + 1400);
assert(
  backWindow.includes("bi bi-arrow-left app-icon"),
  "Cashier Receipt generated bundle is missing the Back arrow icon"
);

const printIndex = receipt.source.indexOf("printButton");
assert(printIndex >= 0, "Cashier Receipt print button missing from generated bundle");
const printWindow = receipt.source.slice(Math.max(0, printIndex - 1400), printIndex + 1400);
assert(
  printWindow.includes("bi bi-check-lg app-icon"),
  "Cashier Receipt generated bundle is missing the Print check icon"
);

console.log(`Generated React build contract: PASS (${build}, ${receipt.ref})`);
