import { useCallback, useEffect, useRef, useState } from "react";
import { getPlatformRevenueSharePaymentHistory } from "@/data/platformTenantService";
import "@/ui/dynamic-field.css";
import "@/ui/platform-payment-history.css";

const statuses = [
  ["all", "ทั้งหมด"],
  ["approved", "อนุมัติแล้ว"],
  ["pending", "รอตรวจสอบ"],
  ["rejected", "ปฏิเสธ"],
];

const money = cents =>
  Number.isSafeInteger(cents)
    ? new Intl.NumberFormat("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)
    : "—";

const when = value => {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("th-TH", {
        timeZone: "Asia/Bangkok",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(date);
};

const channelLabel = {
  stripe_promptpay: "Stripe Sandbox",
  line_companion: "LINE ผ่าน PG Connect",
  superadmin_manual: "โอนเงิน · Superadmin ตรวจสอบ",
  manual: "โอนเงิน · Superadmin ตรวจสอบ",
  slip2go: "โอนเงิน · ระบบตรวจสลิป",
  google_vision: "โอนเงิน · Google Vision",
  slip2go_fallback_vision: "โอนเงิน · ระบบตรวจสลิป",
};

const stateLabel = {
  approved: "อนุมัติแล้ว",
  pending: "รอตรวจสอบ",
  rejected: "ปฏิเสธ",
  unknown: "ต้องตรวจสอบ",
};
const stateClass = {
  approved: "verified", pending: "checkout_ready", rejected: "failed", unknown: "needs_review",
};

export function PlatformPaymentHistory({ tenantId, refreshVersion = 0, onOpenReview }) {
  const [filter, setFilter] = useState("all");
  const [revision, setRevision] = useState(0);
  const tableScrollRef = useRef(null);
  const dragRef = useRef(null);

  const beginDrag = useCallback(event => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const el = tableScrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    dragRef.current = { x: event.clientX, left: el.scrollLeft, pointerId: event.pointerId, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, []);

  const dragTable = useCallback(event => {
    const el = tableScrollRef.current;
    const d = dragRef.current;
    if (!el || !d || event.pointerId !== d.pointerId) return;
    const dx = event.clientX - d.x;
    if (Math.abs(dx) > 3) {
      d.moved = true;
      el.scrollLeft = d.left - dx;
      event.preventDefault();
    }
  }, []);

  const stopDrag = useCallback(event => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const queryKey = JSON.stringify([tenantId || "", revision, refreshVersion, filter]);
  const [loaded, setData] = useState({ status: "loading", items: [], hasMore: false, key: "" });
  const data = loaded.key === queryKey ? loaded : { status: "loading", items: [], hasMore: false };

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return undefined;
    let gesture = null;
    const start = e => {
      gesture = e.touches.length === 1 && el.scrollWidth > el.clientWidth
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY, left: el.scrollLeft, axis: null }
        : null;
    };
    const move = e => {
      if (!gesture || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - gesture.x;
      const dy = e.touches[0].clientY - gesture.y;
      if (!gesture.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 6) {
        gesture.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "horizontal" : "vertical";
      }
      if (gesture.axis !== "horizontal") return;
      if (e.cancelable) e.preventDefault();
      el.scrollLeft = gesture.left - dx;
    };
    const stop = () => { gesture = null; };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", stop, { passive: true });
    el.addEventListener("touchcancel", stop, { passive: true });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", stop);
      el.removeEventListener("touchcancel", stop);
    };
  }, [data.status, data.items.length]);

  useEffect(() => {
    let current = true;
    setData({ status: "loading", items: [], hasMore: false, key: queryKey });
    getPlatformRevenueSharePaymentHistory({
      status: filter,
      ...(tenantId ? { tenantId } : {}),
    }).then(result => {
      if (!current) return;
      if (result?.source !== "firebase_revenue_share_payment_records" ||
          result.currency !== "THB" || !Array.isArray(result.items) ||
          result.items.length > 200 || typeof result.hasMore !== "boolean")
        throw Error("PAYMENT_HISTORY_UNVERIFIED");
      const normalized = result.items.map(item => {
        if (!item || typeof item.tenantId !== "string" || !item.tenantId ||
            typeof item.paymentId !== "string" || !item.paymentId ||
            (tenantId && item.tenantId !== tenantId) ||
            !Object.hasOwn(stateLabel, item.status) ||
            (filter !== "all" && item.status !== filter) ||
            (item.amountCents !== null && (!Number.isSafeInteger(item.amountCents) || item.amountCents < 0)))
          throw Error("PAYMENT_HISTORY_ROW_UNVERIFIED");
        const periodTag = item.periodStart
          ? (item.periodEnd && item.periodEnd !== item.periodStart ? `${item.periodStart}–${item.periodEnd}` : item.periodStart)
          : item.paymentId;
        return {
          paymentId: item.tenantId + "/" + item.paymentId,
          tenantName: item.tenantName || item.tenantId,
          createdAt: item.submittedAt || "",
          periodTag,
          channel: item.provider,
          amountCents: item.amountCents,
          status: item.status,
        };
      });
      setData({ status: "ready", items: normalized, hasMore: result.hasMore, key: queryKey });
    }).catch(() => {
      if (current) setData({ status: "error", items: [], hasMore: false, key: queryKey });
    });
    return () => { current = false; };
  }, [queryKey, tenantId, filter]);

  const visible = data.items;

  const refresh = useCallback(() => setRevision(v => v + 1), []);

  return (
    <section className="card m7-platform-payment-history" id="platformPaymentHistoryTitle" data-m7-platform-payment-history data-firebase-payment-history>
      <div className="m7-platform-payment-history-head">
        <div>
          <h2><i className="bi bi-clock-history" aria-hidden="true" /> ประวัติการชำระค่าบริการของร้านค้า</h2>
          <p>รายการที่บันทึกในระบบส่วนแบ่ง Delivery (แสดงประวัติทุกช่วงเวลา ไม่ถูกจำกัดโดยตัวกรองยอดขาย) · ดูหลักฐานค่าบริการอื่นผ่านตรวจสอบรายการ</p>
        </div>
        <div className="m7-platform-payment-history-head-actions">
          {onOpenReview ? <button type="button" className="btn btn-sm" onClick={onOpenReview}>
            <i className="bi bi-receipt-cutoff" aria-hidden="true" /> ตรวจสอบรายการ
          </button> : null}
          <button type="button" className="btn btn-sm" onClick={refresh} disabled={data.status === "loading"}>
            <i className="bi bi-arrow-clockwise" aria-hidden="true" /> รีเฟรชรายการ
          </button>
        </div>
      </div>
      <div className="m7-platform-payment-history-toolbar">
        <div className="m7-platform-payment-history-filter-shell">
          <div className="m7-platform-payment-history-filters" role="group" aria-label="กรองสถานะการชำระ เลื่อนซ้ายขวาเพื่อดูตัวเลือกทั้งหมด" tabIndex={0}>
            {statuses.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={filter === value ? "active" : ""}
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

      </div>
      {data.status === "loading" ? (
        <p className="m7-platform-payment-history-empty" role="status">กำลังโหลดประวัติการชำระ…</p>
      ) : data.status === "error" ? (
        <div className="m7-platform-payment-history-empty" role="alert">ไม่สามารถยืนยันประวัติการชำระจากระบบบัญชีได้ กรุณารีเฟรชอีกครั้ง</div>
      ) : (
        <>
          {data.hasMore ? (
            <p className="m7-platform-payment-history-note">แสดงไม่เกิน 200 รายการล่าสุดตามตัวกรองนี้ เลือกร้านหรือสถานะเพื่อจำกัดผลลัพธ์</p>
          ) : null}
          {visible.length ? (
            <div className="m7-platform-payment-history-table-shell">
              <div
                className="m7-platform-payment-history-table-wrap"
                ref={tableScrollRef}
                onPointerDown={beginDrag}
                onPointerMove={dragTable}
                onPointerUp={stopDrag}
                onPointerCancel={stopDrag}
                role="region"
                aria-label="ตารางประวัติการชำระค่าบริการ เลื่อนซ้ายขวาเพื่อดูข้อมูลทุกคอลัมน์"
                tabIndex={0}
              >
                <table>
                  <thead>
                    <tr>
                      <th>ร้านค้า / ประเภท</th>
                      <th>วันที่ทำรายการ</th>
                      <th>รอบที่ชำระ / ช่องทาง</th>
                      <th>ยอดทำรายการ</th>
                      <th>ยอดที่บันทึกอนุมัติ</th>
                      <th>สถานะการชำระ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(item => (
                      <tr key={item.paymentId}>
                        <td>
                          <strong>{item.tenantName}</strong>
                          <small>ส่วนแบ่ง Delivery</small>
                        </td>
                        <td>{when(item.createdAt)}</td>
                        <td>
                          <code title={item.periodTag}>{item.periodTag}</code>
                          <small>{channelLabel[item.channel] || "ไม่ทราบช่องทาง"}</small>
                        </td>
                        <td>{money(item.amountCents)} ฿</td>
                        <td className="m7-history-verified-amount">{item.status === "approved" ? money(item.amountCents) + " ฿" : "—"}</td>
                        <td>
                          <span className={`m7-history-status is-${stateClass[item.status]}`}>
                            {stateLabel[item.status]}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="m7-platform-payment-history-swipe-hint">
                <i className="bi bi-arrow-left-right" aria-hidden="true" /> ปัดหรือลากซ้าย–ขวาเพื่อดูข้อมูลทั้งหมด
              </div>
            </div>
          ) : (
            <p className="m7-platform-payment-history-empty">
              <i className="bi bi-inbox" aria-hidden="true" /> ไม่พบประวัติการชำระตามตัวกรองที่เลือก
            </p>
          )}
        </>
      )}
    </section>
  );
}
