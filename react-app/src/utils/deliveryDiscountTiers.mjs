// Merchant-funded food discount displayed immediately below delivery charge.
// It never changes the courier's real delivery fee, even when the discount is
// larger than that fee. Compare exactly rounded integer satang.
const cents = value => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (String(value).trim() === '') return null;
  const n = Number(value), satang = Math.round(n * 100);
  return Number.isFinite(n) && n >= 0 && Number.isSafeInteger(satang) &&
    Math.abs(n * 100 - satang) < 0.00001 ? satang : null;
};
export function normalizeDeliveryDiscount(value) {
  const row = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const tiers = Array.isArray(row.tiers) ? row.tiers : [];
  return { enabled: row.enabled === true, tiers: tiers.map((tier, index) => ({
    id: String(tier?.id || `tier-${index + 1}`),
    minimumSubtotal: Number(tier?.minimumSubtotal ?? 0),
    amount: Number(tier?.amount ?? 0),
  })) };
}
export function serializeDeliveryDiscount(value) {
  const row = normalizeDeliveryDiscount(value);
  const ids = new Set(), minimums = new Set();
  // An OFF promotion must not prevent saving unrelated shop settings.
  // Keep complete drafts; discard empty, non-actionable rows while OFF.
  const candidates = row.enabled ? row.tiers : row.tiers.filter(tier =>
    Number(tier.minimumSubtotal) > 0 && Number(tier.amount) > 0);
  const tiers = candidates.map(tier => {
    const minimum = cents(tier.minimumSubtotal), amount = cents(tier.amount);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(tier.id) || ids.has(tier.id) ||
      minimum === null || minimum <= 0 || amount === null || amount <= 0 ||
      minimum > 100000000 || amount > 100000000 || amount > minimum || minimums.has(minimum)) {
      throw new Error('DELIVERY_DISCOUNT_TIER_INVALID');
    }
    ids.add(tier.id);minimums.add(minimum);
    return { id: tier.id, minimumSubtotal: minimum / 100, amount: amount / 100 };
  });
  if (row.enabled && tiers.length === 0) throw new Error('DELIVERY_DISCOUNT_TIER_REQUIRED');
  return { enabled: row.enabled, tiers };
}
export function calculateDeliveryDiscount(configuration, subtotal, { freeShippingApplied = false } = {}) {
  if (!configuration?.enabled || freeShippingApplied) return { amount: 0, tier: null };
  const subtotalSatang = cents(subtotal);
  if (subtotalSatang === null) return { amount: 0, tier: null };
  let best = null;
  for (const tier of Array.isArray(configuration.tiers) ? configuration.tiers : []) {
    const threshold = cents(tier.minimumSubtotal), amount = cents(tier.amount);
    if (threshold === null || amount === null || threshold <= 0 || amount <= 0 ||
      amount > threshold || subtotalSatang < threshold) continue;
    if (!best || threshold > best.threshold) best = { threshold, amount, tier };
  }
  return best ? { amount: Math.min(best.amount, subtotalSatang) / 100, tier: best.tier } : { amount: 0, tier: null };
}
