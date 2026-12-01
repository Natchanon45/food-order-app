// Retail category metadata only. Never modifies product prices or inventory.
export function categoryMetadata(input = {}, existing = {}, fallbackOrder = 0) {
  const active = Object.hasOwn(input, "active") ? input.active : (existing.active ?? true);
  const raw = Object.hasOwn(input, "sortOrder") ? input.sortOrder : (existing.sortOrder ?? fallbackOrder);
  if (typeof active !== "boolean") throw Error("CATEGORY_ACTIVE_INVALID");
  if (typeof raw !== "number" && (typeof raw !== "string" || !/^\d+$/.test(raw.trim())))
    throw Error("CATEGORY_SORT_INVALID");
  const sortOrder = Number(raw);
  if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 1000000)
    throw Error("CATEGORY_SORT_INVALID");
  return {active, sortOrder};
}

export function categoryMatchesStatus(category, status) {
  if (status === "active") return !category.derived && category.active !== false;
  if (status === "inactive") return !category.derived && category.active === false;
  if (status === "used") return !category.derived && category.productCount > 0;
  if (status === "empty") return !category.derived && category.productCount <= 0;
  if (status === "derived") return category.derived === true;
  return status === "all";
}

export function nextCategorySortOrder(categories) {
  const orders = (Array.isArray(categories) ? categories : [])
    .map(category => category.sortOrder)
    .filter(order => Number.isSafeInteger(order) && order >= 0 && order <= 1000000);
  return orders.length ? Math.min(1000000, Math.max(...orders) + 1) : 1;
}
