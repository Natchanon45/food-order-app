import {useEffect,useId,useState} from "react";
import "../ui/provider-receipt-history.css";
import {projectProviderReceiptHistory} from "../data/providerReceiptHistory.mjs";

const money=amount=>new Intl.NumberFormat("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2}).format(amount/100);
const date=value=>new Intl.DateTimeFormat("th-TH",{timeZone:"Asia/Bangkok",dateStyle:"medium",timeStyle:"short"}).format(new Date(value));
export function ProviderReceiptHistoryView({scope,loadHistory}){
 const limit=scope==="platform"?10:50;
 const regionId=useId();
 const [open,setOpen]=useState(false);
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState(null);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let cancelled=false;
  setLoading(true);setResult(null);setError(false);
  Promise.resolve().then(()=>loadHistory({scope,limit})).then(data=>{
   const next=projectProviderReceiptHistory(data,scope,limit);
   if(!cancelled)setResult(next);
  }).catch(()=>{if(!cancelled)setError(true);}).finally(()=>{if(!cancelled)setLoading(false);});
  return()=>{cancelled=true;};
 },[open,scope,limit,revision,loadHistory]);
 const rows=!loading&&!error?(result?.items||[]):[];
 const status=loading?"กำลังโหลดข้อมูลจาก Firebase…":error?"ยังไม่สามารถอ่านประวัติธุรกรรมได้ กรุณารีเฟรช":!result?"":rows.length===0?"ยังไม่มีรายการธุรกรรมจากผู้ให้บริการ":"";
 return <section className={scope==="platform"?"platform-companion-members":"payment-companion-panel payment-companion-activity"} aria-label="ประวัติธุรกรรมจากผู้ให้บริการ" data-provider-receipt-history>
  <div className="payment-companion-section-heading provider-receipt-heading">
   <div className="payment-companion-section-title provider-receipt-title"><i className="bi bi-clock-history" aria-hidden="true"/><div><strong>ประวัติธุรกรรมจากผู้ให้บริการ</strong><small>แยกจากข้อมูลแจ้งเตือน Android · ไม่ใช่การยืนยันการชำระ</small></div></div>
   <div className="provider-receipt-actions"><button type="button" className="btn btn-sm payment-companion-refresh" aria-expanded={open} aria-controls={regionId} onClick={()=>{setResult(null);setError(false);setLoading(!open);setOpen(!open);}}>{open?"ซ่อนรายการ":"ดูรายการ"}</button>
   {open?<button type="button" className="btn btn-sm payment-companion-refresh" disabled={loading} onClick={()=>{setResult(null);setError(false);setLoading(true);setRevision(n=>n+1);}}><i className="bi bi-arrow-clockwise" aria-hidden="true"/> รีเฟรช</button>:null}</div>
  </div>
  <div id={regionId} hidden={!open} aria-busy={open&&loading}>
  {open?<>
   {status?<p className="payment-companion-empty" role={!loading&&error?"alert":"status"}>{status}</p>:null}
   {rows.length>0&&scope==="platform"?<div className="platform-companion-members">
    {rows.map(row=><div className="platform-companion-member" key={row.id}>
     <span>{row.provider}<small>เวลาธุรกรรม {date(row.occurredAt)}</small><small>บันทึกเมื่อ {date(row.recordedAt)}</small><small>รอตรวจสอบ · ยังไม่ยืนยันการชำระ</small></span>
     <span>{money(row.amountMinor)} บาท</span>
    </div>)}
   </div>:rows.length>0?<div className="payment-companion-history-scroll" role="region" aria-label="รายการธุรกรรมจากผู้ให้บริการ" tabIndex={0}>
    <ul className="payment-companion-notice-list">{rows.map(row=><li className="payment-companion-notice" key={row.id}>
     <div className="payment-companion-history-amount"><span className="payment-companion-notice-icon" aria-hidden="true"><i className="bi bi-receipt"/></span><div className="payment-companion-notice-info"><strong>{money(row.amountMinor)} บาท</strong><small>บันทึกเมื่อ {date(row.recordedAt)}</small></div></div>
     <div className="payment-companion-history-data"><small>เวลาธุรกรรม</small><strong>{date(row.occurredAt)}</strong></div>
     <div className="payment-companion-history-data"><small>ผู้ให้บริการ</small><strong>{row.provider}</strong></div>
     <div className="payment-companion-history-state"><span className="payment-companion-unverified">รอตรวจสอบ</span></div>
    </li>)}</ul>
   </div>:null}
   {result?.hasMore?<p className="payment-companion-list-limit">แสดง {limit} รายการล่าสุด</p>:null}
   <p className="payment-companion-footnote">ข้อมูลเพื่อประกอบการตรวจสอบเท่านั้น ไม่ใช่ยอดเครดิตหรือยอดรับเงินที่ยืนยันแล้ว</p>
  </>:null}
  </div>
 </section>;
}
