import {useState,useRef,useEffect} from "react";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";

const labels={revenue_share:"ส่วนแบ่ง Delivery",wallet_topup:"เติมเครดิต Lalamove",hybrid:"Hybrid Invoice",merchant_delivery:"ชำระค่าอาหาร Delivery"};
const keys=["records","recorded","withFileClaim","missingFileClaim","missingBankClaim","conflictingClaim","withoutBankReference","invalidEvidence","stripeWallet"];
const count=n=>Number.isSafeInteger(n)&&n>=0;
function validate(data,tenantId){
 if(data?.ok!==true||data.tenantId!==tenantId||data.mode!=="historical_claim_audit_read_only"||
 ["bankSettlementVerified","sourceCertified","canIssueRealInvoice","canApplyServiceCredit","canReleaseTenant","writesPerformed"].some(k=>data[k]!==false)||
 typeof data.historyTruncated!=="boolean"||Object.keys(labels).some(k=>keys.some(field=>!count(data.channels?.[k]?.[field])))||
 ["ownedClaims","malformedClaims","orphanClaims","duplicateAliasRows","stripeTestReservations"].some(k=>!count(data[k]))||
 data.pgConnect?.platformBankEvidenceAvailable!==false||!count(data.pgConnect.merchantCashierReconciliations)||!count(data.pgConnect.merchantNotices))throw Error("M7_AUDIT_UNVERIFIED");
 return data;
}
export function M7PaymentHistoryAudit({tenantId}){
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const token=useRef(0);
 useEffect(()=>()=>{token.current++},[tenantId]);
 async function run(){
  const id=++token.current;setBusy(true);setFailed(false);setResult(null);
  try{
   const {data}=await httpsCallable(functions,"getPlatformM7PaymentHistoryAudit")({tenantId});
   const checked=validate(data,tenantId);
   if(token.current===id)setResult(checked);
  }catch{if(token.current===id)setFailed(true);}
  finally{if(token.current===id)setBusy(false);}
 }
 return <section className="report-membership-terms" data-m7-payment-history-audit>
  <h4><i className="bi bi-shield-check" aria-hidden="true"/> ตรวจสอบทะเบียนชำระเงินก่อนเปิดใช้ M7</h4>
  <p>อ่านรายการย้อนหลังไม่เกิน 100 รายการต่อประเภท และทะเบียนอ้างอิงไม่เกิน 1,200 รายการ ไม่เปลี่ยนยอดเงินหรือสิทธิ์ร้าน</p>
  <button type="button" className="btn btn-sm" onClick={run} disabled={busy}><i className="bi bi-search" aria-hidden="true"/> {busy?"กำลังตรวจสอบ…":"ตรวจสอบทะเบียนย้อนหลัง"}</button>
  {failed?<p role="alert">ยังตรวจสอบทะเบียนไม่ได้ กรุณาลองใหม่</p>:null}
  {result?.tenantId===tenantId?<div role="status" style={{display:"grid",gap:8,minWidth:0}}>
   {result.historyTruncated?<p>ข้อมูลเกินขอบเขตการตรวจ ต้องตรวจรายการเพิ่มเติมก่อนสรุป</p>:null}
   {Object.entries(labels).map(([k,label])=>{const r=result.channels[k];return <article key={k} style={{padding:10,border:"1px solid #dce5df",borderRadius:8,minWidth:0}}>
    <strong>{label} · {r.records} รายการ</strong>
    <p style={{margin:0}}>บันทึกชำระ/ตรวจผ่าน {r.recorded} · มีทะเบียนไฟล์ตรงกัน {r.withFileClaim}</p>
    <p style={{margin:0}}>ไม่พบ/ไม่ตรงทะเบียนไฟล์ {r.missingFileClaim} · ขาดทะเบียนเลขธุรกรรม {r.missingBankClaim} · ไม่มีเลขธุรกรรม {r.withoutBankReference}</p>
    <p style={{margin:0}}>อ้างอิงขัดแย้ง {r.conflictingClaim} · หลักฐานผิดรูปแบบ {r.invalidEvidence}{r.stripeWallet?" · Stripe Wallet "+r.stripeWallet:""}</p>
   </article>})}
   <p>ทะเบียนอ้างอิง {result.ownedClaims} · ไม่พบรายการต้นทางในชุดที่อ่าน {result.orphanClaims} · ผิดรูปแบบ {result.malformedClaims} · อ้างอิงซ้ำในชุดข้อมูล {result.duplicateAliasRows}</p>
   <p>PG Connect: แจ้งเตือนร้าน {result.pgConnect.merchantNotices} · แคชเชียร์ยืนยัน {result.pgConnect.merchantCashierReconciliations} · ยังไม่ใช่หลักฐานเงินเข้า Platform</p>
   <p>Stripe TEST: {result.stripeTestReservations} รายการ ไม่ใช่เงินรับจริง</p>
   <p>ผลตรวจนี้ไม่ใช่การรับรองยอดหนี้หรืออนุมัติสมาชิก ไม่สามารถเปิด Invoice, Service Credit หรือคืนสิทธิ์ได้จากหน้านี้</p>
  </div>:null}
 </section>;
}
