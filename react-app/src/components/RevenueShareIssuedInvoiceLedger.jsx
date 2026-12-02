import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { listOwnIssuedHybridInvoices } from "@/data/hybridIssuedInvoiceStatusClient";

// Reuse the existing Firebase read-only ledger. A recorded Paid status is
// not bank reconciliation; do not infer a zero debt or activate payment.
export function RevenueShareIssuedInvoiceLedger({ tenantId, intlLocale, money, displayDate, expanded, onExpandedChange }) {
  const rc = (th,en) => intlLocale.startsWith("th") ? th : en;
  const [page,setPage] = useState(null);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, [tenantId]);
  async function load(cursor = null) {
    const token = ++request.current;
    setBusy(true); setFailed(false);
    try {
      const next = await listOwnIssuedHybridInvoices({ expectedTenantId: tenantId, cursor });
      if (request.current !== token) return;
      setPage(previous => ({ ...next, items: cursor ? [...new Map([...(previous?.items || []), ...next.items].map(item => [item.id,item])).values()] : next.items }));
    } catch {
      if (request.current === token) setFailed(true);
    } finally { if (request.current === token) setBusy(false); }
  }
  useEffect(() => {
    if (expanded && !page && !busy && !failed) load();
  }, [expanded, page, busy, failed, tenantId]);
  function toggle() {
    onExpandedChange(!expanded);
  }
  const statusLabel = status => ({
    issued: rc("ยังไม่ส่งหลักฐาน", "Not submitted"),
    pending_review: rc("รอตรวจสลิป", "Pending review"),
    paid: rc("บันทึก Paid ใน Firebase (รอตรวจสอบหลักฐานธนาคาร)", "Recorded Paid in Firebase (bank proof unverified)"),
    rejected: rc("ปฏิเสธ", "Rejected"),
    needs_review: rc("ต้องตรวจสอบหลักฐาน", "Evidence needs review"),
  })[status] || rc("ยังยืนยันสถานะไม่ได้","Unverified status");
  return <section className="card report-billing-workspace report-finance-consolidated report-settled-invoice-card" id="merchantBillingWorkspace" aria-labelledby="reportModernSummaryTitle">
    <div className="report-modern-heading report-settled-invoice-heading">
      <div className="report-settled-invoice-content">
        <div className="report-settled-invoice-title-row">
          <h2 id="reportModernSummaryTitle"><i className="bi bi-receipt-cutoff" aria-hidden="true"></i> {rc("ทะเบียน Invoice ที่ออกแล้ว", "Issued invoice ledger")}</h2>
        </div>
        <p>{rc("ดูรายการที่ออกใบเรียกเก็บจริงและสถานะการชำระ", "Review issued invoices and payment status")}</p>
      </div>
      <button type="button" className="report-issued-invoice-toggle" aria-expanded={expanded} aria-controls="merchantInvoiceActions" aria-label={expanded?rc("ยุบทะเบียน Invoice","Collapse issued invoices"):rc("ขยายทะเบียน Invoice","Expand issued invoices")} title={expanded?rc("ยุบทะเบียน Invoice","Collapse issued invoices"):rc("ขยายทะเบียน Invoice","Expand issued invoices")} onClick={toggle}>
        <i className={"bi "+(expanded?"bi-chevron-up":"bi-chevron-down")} aria-hidden="true"></i>
      </button>
    </div>
    <div className="report-finance-invoice-panel" id="merchantInvoiceActions" hidden={!expanded}>
      {busy ? <p role="status">{rc("กำลังโหลดทะเบียน Invoice","Loading invoices")}</p> : null}
      {failed ? <p role="alert">{rc("ยังยืนยันข้อมูลบัญชีไม่ได้ กรุณาลองอีกครั้ง","Invoice ledger not yet verified. Please retry.")}</p> : null}
      {!busy && !failed && page?.items.length === 0 ? <p>{rc("ยังไม่มี Invoice ที่ออกแล้ว","No issued invoices yet")}</p> : null}
      <div className="m7-invoice-list">
        {!failed && page?.items.map(item => <article className="m7-invoice-card" key={item.id}>
          <div className="m7-invoice-card-header">
            <div className="m7-invoice-identity"><span className="m7-invoice-eyebrow">{displayDate(item.date)}</span><h4>{item.id}</h4></div>
            <span className="m7-invoice-status">{statusLabel(item.displayStatus)}</span>
          </div>
          <div className="m7-invoice-amounts"><div className="m7-invoice-amount-primary"><span>{rc("ยอด Invoice","Invoice total")}</span><strong>{money(item.amount)} {rc("บาท","THB")}</strong></div></div>
        </article>)}
      </div>
      {page?.hasMore ? <button type="button" className="btn btn-sm" disabled={busy} onClick={()=>load(page.cursor)}>{rc("โหลดเพิ่มเติม","Load more")}</button> : null}
      <button type="button" className="btn btn-sm" disabled={busy} onClick={()=>load()}><i className="bi bi-arrow-clockwise" aria-hidden="true"></i> {rc("รีเฟรช","Refresh")}</button>
      <Link className="btn btn-sm" to="/reports/hybrid-billing">{rc("ดูรายละเอียดทะเบียน Invoice","View invoice details")}</Link>
    </div>
  </section>;
}
