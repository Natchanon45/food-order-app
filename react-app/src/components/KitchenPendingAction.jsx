import { useRef, useState } from "react";

// Ref is the synchronous lock: two clicks before React commits still send
// only one request. The rendered state is scoped to the individual bill.
export function useKitchenPendingActions() {
  const active = useRef(new Map());
  const [pending, setPending] = useState({});
  const begin = (id, action) => {
    if (!id || active.current.has(id)) return false;
    active.current.set(id, action);
    setPending(Object.fromEntries(active.current));
    return true;
  };
  const end = id => {
    active.current.delete(id);
    setPending(Object.fromEntries(active.current));
  };
  return { pending, begin, end, isPending: id => active.current.has(id) };
}
export function KitchenStatusButton({ order, status, label, cls, icon, actionClass, pending, loadingLabel, disabled, onStatus }) {
  return <button className={`btn ${cls} kitchen-status-action ${actionClass || ""}`}
    type="button" data-id={order.id} data-status={status}
    aria-label={pending ? `${label} — ${loadingLabel}` : label}
    aria-busy={pending || undefined} disabled={pending || disabled}
    onClick={() => onStatus(order, status)}>
    {pending ? <svg className="kitchen-action-spinner" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="2" opacity=".28"/><path d="M10 3a7 7 0 0 1 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg> : <i className={`bi bi-${icon}`} aria-hidden="true"></i>}
    <span>{pending ? loadingLabel : label}</span>
  </button>;
}
