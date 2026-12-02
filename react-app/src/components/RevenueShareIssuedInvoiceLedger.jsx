import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { listOwnIssuedHybridInvoices } from "@/data/hybridIssuedInvoiceStatusClient";

// LUKKAJA M7IssuedInvoiceList presentation adapted to the read-only Firebase
// journal. No fabricated credit, bank settlement, due date or debt badge.
export function RevenueShareIssuedInvoiceLedger({tenantId,intlLocale,money,displayDate,expanded,onExpandedChange}) {
  const rc=(th,en)=>intlLocale.startsWith("th")?th:en;
  const [page,setPage]=useState(null);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const request=useRef(0);
  useEffect(()=>()=>{request.current+=1;},[tenantId]);
  async function load(cursor=null) {
    const token=++request.current;
    setBusy(true);setFailed(false);
    try {
      const next=await listOwnIssuedHybridInvoices({expectedTenantId:tenantId,cursor});
      if(request.current!==token)return;
      setPage(previous=>({...next,items:cursor?[...new Map([...(previous?.items||[]),...next.items].map(item=>[item.id,item])).values()]:next.items}));
    }catch{if(request.current===token)setFailed(true);}
    finally{if(request.current===token)setBusy(false);}
  }
  useEffect(()=>{if(expanded&&!page&&!busy&&!failed)load();},[expanded,page,busy,failed,tenantId]);
  const rows=failed?[]:page?.items||[];
  const active=rows.filter(item=>item.displayStatus!=="paid");
  const closed=rows.filter(item=>item.displayStatus==="paid");
  const status=item=>({
    issued:rc("ออกใบเรียกเก็บแล้ว","Issued"),
    pending_review:rc("รอตรวจรับ","Under review"),
    paid:rc("บันทึกชำระแล้ว","Recorded paid"),
    rejected:rc("สลิปถูกปฏิเสธ","Payment rejected"),
    needs_review:rc("ต้องตรวจสอบหลักฐาน","Evidence needs review"),
  })[item.displayStatus]||rc("ยังยืนยันสถานะไม่ได้","Unverified status");
  const kind=item=>({fixed_monthly:rc("รายเดือน","Monthly"),delivery_daily:rc("Delivery รายวัน","Daily Delivery"),delivery_threshold:rc("Delivery ถึงเพดาน","Delivery threshold")})[item.kind]||rc("Invoice","Invoice");
  const renderInvoice=item=><article className="m7-invoice-card" key={item.id} data-m7-invoice-key={item.id}>
    <div className="m7-invoice-card-header">
      <div className="m7-invoice-identity"><span className="m7-invoice-eyebrow">{rc("ใบเรียกเก็บที่ออกจริง","Issued invoice")}</span>
        <h4>{item.kind==="fixed_monthly"?rc("ชำระค่าบริการแพลตฟอร์ม","Pay Platform service fee"):rc("ชำระส่วนแบ่ง Delivery","Pay Delivery revenue share")}<small className="m7-invoice-kind-detail">{kind(item)}</small></h4>
        <small>{rc("วันที่ออก Invoice","Invoice date")}: {displayDate(item.date)}</small>
      </div>
      <span className={"m7-invoice-status "+(item.displayStatus==="paid"?"is-settled":"is-pending")} data-m7-invoice-state={item.displayStatus}>{status(item)}</span>
    </div>
    <div className="m7-invoice-amounts"><div className="m7-invoice-amount-primary">
      <span>{rc("ยอด Invoice เต็ม","Gross invoice")}</span><strong>{money(item.amount)} ฿</strong>
    </div></div>
    <div className="m7-invoice-metadata">
      <div><span>{rc("กำหนดชำระ","Due date")}</span><strong>—</strong></div>
      <div><span>{rc("สถานะสลิป","Receipt status")}</span><strong>{status(item)}</strong></div>
      <div><span>{rc("เลขอ้างอิง","Reference")}</span><strong title={item.id}>{item.id}</strong></div>
    </div>
    {item.displayStatus==="paid"?<p className="m7-invoice-review-state is-waiting"><i className="bi bi-info-circle" aria-hidden="true"/> {rc("บันทึก Paid ใน Firebase (รอตรวจสอบหลักฐานธนาคาร)","Recorded Paid in Firebase (bank proof unverified)")}</p>:null}
    <details className="m7-invoice-more" data-m7-invoice-breakdown>
      <summary><span className="m7-invoice-more-heading"><i className="bi bi-receipt-cutoff" aria-hidden="true"/><span><strong>{rc("รายละเอียดการคำนวณยอดชำระ","Payment breakdown")}</strong><small>{rc("ยอด Invoice · เครดิต · ยอดชำระที่ตรวจสอบแล้ว","Invoice amount · credit · verified payments")}</small></span></span><i className="bi bi-chevron-down" aria-hidden="true"/></summary>
      <div className="m7-invoice-breakdown-body">
        <dl className="m7-invoice-breakdown">
          <div className="is-gross"><dt><i className="bi bi-receipt" aria-hidden="true"/> {rc("ยอด Invoice เต็ม","Gross invoice")}</dt><dd>{money(item.amount)} <small>฿</small></dd></div>
          <div className="is-credit"><dt><i className="bi bi-wallet2" aria-hidden="true"/> {rc("Service Credit ที่ใช้","Credit applied")}</dt><dd>—</dd></div>
          <div className="is-paid"><dt><i className="bi bi-check-circle" aria-hidden="true"/> {rc("ยอดชำระที่ยืนยันแล้ว","Verified payments")}</dt><dd>—</dd></div>
        </dl>
        <div className="m7-invoice-breakdown-total"><span><i className="bi bi-calculator" aria-hidden="true"/> {rc("ยอดคงเหลือที่ต้องชำระ","Outstanding amount")}</span><strong>—</strong></div>
        <small>{rc("ระบบยังไม่ยืนยันข้อมูลเครดิตและยอดสุทธิ","Credit and net balance are not yet verified")}</small>
      </div>
    </details>
    {item.canPrepareLocalFile===true?<Link className="btn btn-sm" to="/reports/hybrid-billing"><i className="bi bi-receipt" aria-hidden="true"/> {rc("ดูรายละเอียด Invoice","View invoice details")}</Link>:null}
  </article>;
  return <section className="card report-billing-workspace report-finance-consolidated report-settled-invoice-card" id="merchantBillingWorkspace" aria-labelledby="reportModernSummaryTitle">
    <div className="report-modern-heading report-settled-invoice-heading">
      <div className="report-settled-invoice-content"><div className="report-settled-invoice-title-row">
        <h2 id="reportModernSummaryTitle"><i className="bi bi-receipt-cutoff" aria-hidden="true"/> {rc("ทะเบียน Invoice ที่ออกแล้ว","Issued invoice ledger")}</h2>
      </div><p>{rc("ดูรายการที่ออกใบเรียกเก็บจริงและสถานะการชำระ","Review issued invoices and payment status")}</p></div>
      <button type="button" className="report-issued-invoice-toggle" aria-expanded={expanded} aria-controls="merchantInvoiceActions" aria-label={expanded?rc("ยุบทะเบียน Invoice","Collapse issued invoices"):rc("ขยายทะเบียน Invoice","Expand issued invoices")} title={expanded?rc("ยุบทะเบียน Invoice","Collapse issued invoices"):rc("ขยายทะเบียน Invoice","Expand issued invoices")} onClick={()=>onExpandedChange(!expanded)}><i className={"bi "+(expanded?"bi-chevron-up":"bi-chevron-down")} aria-hidden="true"/></button>
    </div>
    <div className="report-finance-invoice-panel" id="merchantInvoiceActions" hidden={!expanded}>
      <div className="report-m7-issued-journal" data-m7-invoice-list={tenantId}>
        <div className="report-section-heading"><div><h3>{rc("Invoice และการชำระเงิน","Invoices and payments")}</h3><p>{rc("ตรวจสอบทะเบียนใบเรียกเก็บและสถานะหลักฐานการชำระ","Review issued invoices and payment evidence")}</p></div>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={()=>load()} data-m7-invoice-refresh><i className="bi bi-arrow-clockwise" aria-hidden="true"/> {busy?rc("กำลังโหลด…","Loading…"):rc("รีเฟรช Invoice","Refresh invoices")}</button>
        </div>
        {busy?<p role="status">{rc("กำลังโหลดทะเบียน Invoice","Loading invoices")}</p>:null}
        {failed?<p className="m7-invoice-open-empty" role="alert">{rc("ยังตรวจสอบ Invoice ไม่ได้ กรุณาลองใหม่หรือติดต่อผู้ดูแล ทั้งนี้ไม่ได้ยืนยันว่าไม่มีหนี้ค้าง","Invoices are currently unavailable; retry or contact support. This does not confirm a zero balance")}</p>:null}
        {!busy&&!failed&&page?.items.length===0?<p className="m7-invoice-open-empty" role="status">{rc("ยังไม่พบ Invoice ที่อ่านได้ในขณะนี้ ไม่ได้ยืนยันว่าไม่มีหนี้ค้าง","No readable invoices found yet; this does not confirm a zero balance")}</p>:null}
        {rows.length>0?<div className="m7-invoice-groups" data-m7-invoice-items>
          <section className="m7-invoice-active-section" aria-label={rc("Invoice ที่ต้องดำเนินการ","Open invoices")} data-m7-open-invoices>
            <div className="m7-invoice-group-heading"><div><h4><i className="bi bi-credit-card" aria-hidden="true"/> {rc("รายการที่ต้องดำเนินการ","Invoices needing action")}</h4><p>{rc("ค้างชำระ รอตรวจสลิป หรือสลิปไม่ผ่าน","Unpaid, awaiting verification, or rejected receipts")}</p></div><span className="m7-invoice-count">{active.length} {rc("รายการ","items")}</span></div>
            {active.length?<div className="m7-invoice-list">{active.map(renderInvoice)}</div>:<p className="m7-invoice-open-empty" role="status">{rc("ยังไม่พบรายการที่ต้องดำเนินการในหน้าที่โหลด ไม่ใช่การรับรองยอดหนี้","No actionable invoices in loaded rows; debt not certified")}</p>}
          </section>
          {closed.length?<details className="m7-invoice-history" data-m7-invoice-history><summary><span><strong><i className="bi bi-check2-circle" aria-hidden="true"/> {rc("รายการที่บันทึกชำระแล้ว","Recorded paid invoices")}</strong><small>{rc("แสดงเมื่อกดขยาย ไม่ปะปนกับ Invoice ที่ต้องชำระ","Expand to view recorded paid entries separately")}</small></span><span className="m7-invoice-count">{closed.length} {rc("รายการ","items")}</span><i className="bi bi-chevron-down" aria-hidden="true"/></summary><div className="m7-invoice-list m7-invoice-closed-list">{closed.map(renderInvoice)}</div></details>:null}
        </div>:null}
        {!failed&&page?.hasMore?<button type="button" className="btn btn-sm" disabled={busy} onClick={()=>load(page.cursor)} data-m7-invoice-more>{rc("ดูเพิ่มเติม","Load more")}</button>:null}
      </div>
    </div>
  </section>;
}
