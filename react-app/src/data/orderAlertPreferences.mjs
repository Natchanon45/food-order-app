// Independent Cashier/Kitchen settings; default ON just like Superadmin.
// An explicit OFF preference persists. The legacy shared key is intentionally
// not reused, so the two workspaces cannot disable each other's alerts.
const roleNames = new Set(["cashier","kitchen"]);

export function orderAlertPreferenceKey(surface) {
  return "penguin_" + (roleNames.has(surface) ? surface : "cashier") + "_order_sound_web_alert_v1";
}
export function readOrderAlertPreference(storage, surface) {
  try { return storage?.getItem(orderAlertPreferenceKey(surface)) !== "off"; }
  catch { return true; }
}
export function writeOrderAlertPreference(storage, surface, enabled) {
  try { storage?.setItem(orderAlertPreferenceKey(surface), enabled ? "on" : "off"); }
  catch { /* localStorage can be disabled by the browser */ }
}
export function browserOrderNotificationAvailable(scope) {
  return !!(scope?.isSecureContext && scope.Notification &&
    scope.Notification.permission === "granted");
}
export function orderArrivalWebAlert(orders, surface) {
  if (!Array.isArray(orders) || orders.length === 0) return null;
  const first = orders[0];
  const bill = String(first?.billNo || first?.billNumber || "").trim().slice(0, 64);
  const suffix = orders.length > 1 ? " • " + orders.length + " รายการใหม่" : "";
  return {
    title: "PENGUIN • มีคำสั่งซื้อใหม่" + suffix,
    body: (surface === "kitchen" ? "ครัว" : "แคชเชียร์") + " • " +
      (bill ? "เลขที่บิล " + bill : "รายการสั่งซื้อใหม่"),
    // Native notifications stay silent because in-page chime/Thai voice
    // already handle sound, avoiding two competing audible signals.
    options: { tag: "penguin-" + (surface === "kitchen" ? "kitchen" : "cashier") +
      "-new-order", silent: true },
  };
}
