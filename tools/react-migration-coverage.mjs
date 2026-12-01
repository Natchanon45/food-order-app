import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(fs.readFileSync(path.join(root, "react-app/migration/master-registry.json"), "utf8"));

function walk(dir, rows = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, rows);
    else rows.push(full);
  }
  return rows;
}

function htmlRoute(file) {
  const rel = path.relative(path.join(root, "public"), file).split(path.sep).join("/");
  if (rel === "index.html") return "/";
  const dir = path.posix.dirname(rel);
  return "/" + dir;
}

const registryRoutes = new Set(registry.routes.map(item => item.route));
const htmlEntries = walk(path.join(root, "public"))
  .filter(file => file.endsWith("/index.html") || file.endsWith("\\index.html"))
  .filter(file => !file.includes(path.join("public", "react") + path.sep));
const htmlRoutes = htmlEntries.map(htmlRoute);
const syncScript = fs.readFileSync(path.join(root, "tools/sync-react-entrypoints.py"), "utf8");
let physicalReactShells = 0;
let pendingShellSync = 0;

for (const file of htmlEntries) {
  const route = htmlRoute(file);
  if (!registryRoutes.has(route)) {
    throw new Error("HTML_ROUTE_NOT_IN_REACT_REGISTRY: " + route);
  }
  const html = fs.readFileSync(file, "utf8");
  if (html.includes("/react/assets/index-")) {
    physicalReactShells += 1;
    continue;
  }
  const relative = path.relative(root, file).split(path.sep).join("/");
  if (!syncScript.includes('"' + relative + '"')) {
    throw new Error("NON_REACT_ENTRYPOINT_NOT_SCHEDULED_FOR_SYNC: " + relative);
  }
  pendingShellSync += 1;
}

for (const required of [
  "/",
  "/cashier",
  "/cashier/quick-order",
  "/cashier/receipt",
  "/cashier/table-qr",
  "/cashier/waiting-queue",
  "/kitchen",
  "/delivery",
  "/takeaway",
  "/order",
  "/admin",
  "/admin/store-settings",
  "/home",
  "/session",
  "/verify-account",
  "/platform",
  "/pos",
  "/pos/backup",
  "/pos/products",
  "/pos/catalog",
  "/pos/categories",
  "/pos/customer-display",
  "/pos/customers",
  "/pos/payables",
  "/pos/purchases",
  "/pos/returns",
  "/pos/sales",
  "/pos/settings",
  "/pos/shifts",
  "/pos/stock-counts",
  "/pos/stock-movements",
  "/pos/suppliers",
  "/pos/tax-invoice",
  "/pos/tax-invoices",
  "/pos/users",
]) {
  if (!registryRoutes.has(required)) {
    throw new Error("REQUIRED_REACT_ROUTE_MISSING: " + required);
  }
}

if (registry.policy?.uiParity !== "1:1") throw new Error("UI_PARITY_POLICY_MUST_BE_1_TO_1");
if (registry.policy?.redesignAllowed !== false) throw new Error("REDESIGN_MUST_BE_DISABLED");
if (registry.policy?.replaceLegacyHtmlJs !== true) throw new Error("LEGACY_REPLACEMENT_POLICY_REQUIRED");
if (registry.policy?.firebaseHostingRequired !== true) throw new Error("FIREBASE_HOSTING_REQUIRED");
if (registry.policy?.preserveExistingUrls !== true) throw new Error("EXISTING_URLS_MUST_BE_PRESERVED");

for (const item of registry.routes) {
  if (item.target !== "react") throw new Error("NON_REACT_TARGET_FOUND: " + item.route);
}

const posCount = registry.routes.filter(item => item.group === "pos").length;
if (posCount !== 22) throw new Error("POS_ROUTE_COUNT_CHANGED: " + posCount);

console.log("React migration coverage: PASS");
console.log("Routes:", registry.routes.length, "| POS:", posCount, "| React shells:", physicalReactShells, "| Pending postbuild shell sync:", pendingShellSync);
