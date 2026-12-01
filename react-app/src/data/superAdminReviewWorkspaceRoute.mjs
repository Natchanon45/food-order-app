// Explicit Superadmin workspace allowlist. Never show private review controls
// on public storefront, merchant, staff or login routes, even when the same
// browser holds a valid Superadmin session.
const SUPERADMIN_REVIEW_PATHS = new Set([
  "/platform",
  "/platform/owners",
  "/platform/pricing",
  "/platform/contact",
  "/platform/hybrid-invoices",
  "/admin/tenants",
  "/super-admin/saas-setup",
]);

export function superAdminReviewWorkspaceRoute(pathname) {
  if (typeof pathname !== "string") return false;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return SUPERADMIN_REVIEW_PATHS.has(normalized);
}
