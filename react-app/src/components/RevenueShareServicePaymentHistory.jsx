import {useEffect,useState} from "react";
import {readMerchantPaymentHistory} from "@/data/revenueShareServicePaymentHistory";
import "@/ui/react-port-m7-merchant-service-history.css";

// SOURCE presentation, Firebase evidence only. Never promote a recorded
// review to Stripe settlement or an independently verified bank receipt.
export function RevenueShareServicePaymentHistory({tenantId,intlLocale,money,displayDateTime,legacyPayments,onRefreshLegacy,onOpenSlip,ocrMessage}) {
  const rc=(th,en)=>intlLocale.startsWith("th")?th:en;
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState("all"),[kind,setKind]=useState("all");
  const [revision,setRevision]=useState(0);
  const scope=JSON.stringify([tenantId,status,kind,revision]);
  const [state,setState]=useState({scope:"",phase:"idle",items:[],hasMore:false});
  const current=state.scope===scope?state:{phase:open?"loading":"idle",items:[],hasMore:false};
  useEffect(()=>{
    if(!open||!tenantId)return;
    let active=true;
    setState({scope,phase:"loading",items:[],hasMore:false});
    readMerchantPaymentHistory(tenantId,{status,kind}).then(data=>{
      if(active)setState({scope,phase:"ready",...data});
    }).catch(()=>{if(active)setState({scope,phase:"error",items:[],hasMore:false});});
    return()=>{active=false;};
  },[open,scope,tenantId,status,kind]);
  const statusLabels={
    pending:rc("รอตรวจสอบ","Pending review"),
    recorded:rc("บันทึกชำระแล้ว","Recorded paid"),
    rejected:rc("ปฏิเสธ","Rejected"),
    needs_review:rc("ต้องตรวจสอบ","Needs review"),
  };
  const filters=[["all",rc("ทั้งหมด","All")],["recorded",rc("บันทึกชำระ","Recorded paid")],["pending",rc("รอตรวจ","Pending")],["rejected",rc("ปฏิเสธ","Rejected")],["needs_review",rc("ต้องตรวจสอบ","Needs review")]];
  const legacy=(Array.isArray(legacyPayments)?legacyPayments:[]).filter(item=>!item.tenant?.id||item.tenant.id===tenantId);
  const fallback=current.phase==="error"&&Array.isArray(legacyPayments);
  const fallbackRows=legacy.map(item=>{
    const amount=Number(item.revenueShareAmount);
    const cents=Number.isFinite(amount)&&amount>=0?Math.round(amount*100):null;
    // Only the old reviewed record, not bank or Stripe verification.
    const status=item.status==="pending"?"pending":item.status==="rejected"?"rejected":
      item.status==="approved"&&item.reviewedAt?"recorded":"needs_review";
    return {paymentId:item.id,invoiceKind:"delivery_daily",sourceKind:"legacy_delivery_revenue_share",
      status,amountCents:cents,recordedCents:status==="recorded"?cents:0,createdAt:item.submittedAt,
      invoiceKey:item.period?.label||""};
  }).filter(row=>(status==="all"||row.status===status)&&(kind==="all"||kind===row.invoiceKind));
  const rows=current.phase==="ready"?current.items:fallback?fallbackRows:[];
  const amount=cents=>Number.isSafeInteger(cents)&&cents>=0?money(cents/100)+" "+rc("บาท","THB"):"—";
  const refresh=()=>{onRefreshLegacy?.();setRevision(v=>v+1);};
  return <details className="report-history-disclosure m7-merchant-payment-history" id="reportPaymentHistoryDisclosure" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><i className="bi bi-clock-history" aria-hidden="true"/><span>{rc("ประวัติการชำระค่าบริการ","Service payment history")}{current.phase==="ready"?" ("+rows.length+")":""}</span><i className="bi bi-chevron-down" aria-hidden="true"/></summary>
    <section className="card m7-merchant-payment-history-card" aria-label={rc("ประวัติการชำระค่าบริการ Platform และส่วนแบ่ง Delivery","Platform and Delivery payment history")}>
      <header className="m7-merchant-payment-history-heading">
        <div><h3>{rc("ประวัติการชำระค่าบริการ","Service payment history")}</h3><p>{rc("ข้อมูลการชำระจากระบบของร้าน · ดูรายการ Invoice ในทะเบียนด้านบน","Shop payment records · see issued invoices above")}</p></div>
        <button type="button" className="m7-merchant-payment-history-refresh" onClick={refresh} disabled={current.phase==="loading"}><i className="bi bi-arrow-clockwise" aria-hidden="true"/> {rc("รีเฟรช","Refresh")}</button>
      </header>
      <div className="m7-merchant-payment-history-toolbar" data-lk-no-dynamic>
        <div className="m7-merchant-payment-history-statuses" role="group" aria-label={rc("กรองสถานะประวัติการชำระ","Filter payment status")} tabIndex={0}>
          {filters.map(([value,label])=><button type="button" key={value} aria-pressed={status===value} className={status===value?"active":""} onClick={()=>setStatus(value)}>{label}</button>)}
        </div>
        <label>{rc("ประเภทค่าบริการ","Service type")} <select value={kind} onChange={e=>setKind(e.target.value)}><option value="all">{rc("ทุกประเภท","All types")}</option><option value="platform">{rc("ค่า Platform","Platform fee")}</option><option value="delivery_daily">{rc("ส่วนแบ่งรายวัน","Daily share")}</option></select></label>
      </div>
      <div id="revenueSharePaymentHistory">
      {current.phase==="loading"||current.phase==="idle"?<div className="m7-merchant-payment-history-empty" role="status">{rc("กำลังโหลดประวัติจากระบบชำระเงิน…","Loading payment records…")}</div>:
        current.phase==="error"&&!fallback?<div className="m7-merchant-payment-history-empty" role="alert">{rc("ไม่สามารถอ่านประวัติจากระบบบัญชีได้ กรุณากดรีเฟรชอีกครั้ง","Payment history unavailable. Please refresh.")}</div>:<>
        {fallback?<p className="m7-merchant-payment-history-more" role="status">{rc("ยังอ่านทะเบียนรวมไม่ได้ แสดงเฉพาะประวัติส่วนแบ่งเดิมที่โหลดได้ (ไม่เกิน 50 รายการ)","Unified history unavailable. Showing only loaded legacy share records (up to 50).")}</p>:null}
        {current.hasMore?<p className="m7-merchant-payment-history-more">{rc("แสดงไม่เกิน 200 รายการล่าสุดต่อแหล่งข้อมูล","Showing a bounded recent history (up to 200 per source).")}</p>:null}
        {rows.length?<div className="m7-merchant-payment-history-list">
          {rows.map(item=>{
            const old=item.sourceKind==="legacy_delivery_revenue_share"?legacy.find(row=>row.id===item.paymentId):null;
            const ocr=old?ocrMessage?.(old.ocr):null;
            const historicalShare=old?Number(old.revenueShareAmount):null;
            const historicalRecorded=old?Number(old.platformAmountDue):null;
            const historicalPrepaidGap=old&&Number.isFinite(historicalRecorded)&&Number.isFinite(historicalShare)&&historicalRecorded>historicalShare+0.009;
            return <article className="m7-merchant-payment-history-item" key={item.sourceKind+":"+item.paymentId}>
              <div className="m7-merchant-payment-history-item-main">
                <strong><i className={"bi bi-"+(item.invoiceKind==="delivery_daily"?"calendar-day":"receipt")} aria-hidden="true"/> {item.invoiceKind==="delivery_daily"?rc("ส่วนแบ่ง Delivery รายวัน","Daily Delivery share"):rc("ค่าบริการ Platform","Platform fee")}</strong>
                <small>{displayDateTime(item.createdAt)}</small>
                <small>{item.sourceKind==="legacy_delivery_revenue_share"?rc("โอนเงิน · ระบบตรวจสลิป","Transfer · slip review"):rc("หลักฐานชำระ Invoice","Invoice payment evidence")}</small>
                {item.invoiceKey?<small>{rc("Invoice/รอบ","Invoice/period")}: {item.invoiceKey}</small>:null}
                {historicalPrepaidGap?<small>{rc("ยอดบันทึกเดิม "+money(historicalRecorded)+" บาท รวมรายการขนส่ง ไม่ใช่ยอดส่วนแบ่งค้างชำระใหม่","Historical recorded amount includes delivery, not new share debt")}</small>:null}
                {ocr?<small><i className="bi bi-shield-check" aria-hidden="true"/> {ocr.text}</small>:null}
                {old?.reviewNote?<small>{old.reviewNote}</small>:null}
                {old?.slip?.path||old?.slip?.url?<button className="btn btn-sm" type="button" data-report-view-slip={old.id} onClick={()=>onOpenSlip(old)}><i className="bi bi-receipt" aria-hidden="true"/> {rc("ดูสลิป","View slip")}</button>:null}
              </div>
              <div className="m7-merchant-payment-history-amounts">
                <span>{rc("ยอดทำรายการ","Recorded amount")} <strong>{amount(item.amountCents)}</strong></span>
                <span>{rc("บันทึกชำระ","Recorded paid")} <strong>{amount(item.recordedCents)}</strong></span>
                {item.status==="recorded"?<small>{rc("ตามหลักฐานในระบบ ไม่ใช่การยืนยัน Settlement","System evidence, not independent settlement")}</small>:null}
              </div>
              <span className={"m7-merchant-payment-history-state is-"+({recorded:"verified",pending:"checkout_ready",rejected:"failed",needs_review:"needs_review"}[item.status]||"needs_review")}>{statusLabels[item.status]}</span>
            </article>;
          })}
        </div>:<div className="m7-merchant-payment-history-empty"><i className="bi bi-inbox" aria-hidden="true"/> {fallback?rc("ไม่พบประวัติส่วนแบ่งเดิมที่โหลดได้ตามตัวกรองนี้","No loaded legacy records match these filters"):rc("ไม่พบรายการชำระค่าบริการตามตัวกรองนี้","No payment records match these filters")}</div>}
      </>}
      </div>
    </section>
  </details>;
}
