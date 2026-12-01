// Presentation-only alias. The original provider name, internal identifiers,
// API error codes, bank-slip workflow and Superadmin configuration are intact.
// Only the explicitly privileged Superadmin areas may display the brand.
const superadminPaths = ["/admin/tenants", "/admin/users", "/platform", "/super-admin"];

export function isSuperadminSection(pathname = "") {
  const path = String(pathname || "").split("?")[0].split("#")[0];
  return superadminPaths.some(prefix => path === prefix || path.startsWith(prefix + "/"));
}

export function merchantVisibleSlipProviderName(value, pathname = "") {
  if (isSuperadminSection(pathname) || typeof value !== "string") return value;
  return value.replace(/Slip2Go/gi, "ระบบตรวจสลิป");
}
