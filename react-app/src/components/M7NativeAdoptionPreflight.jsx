import {useState,useRef,useEffect} from "react";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";

const fields={tenantActive:"ร้านเปิดใช้งาน",ownerActive:"บัญชี Owner ถูกต้อง",pendingConsent:"มีคำยอมรับจาก Owner",currentOffer:"ราคาในคำขอตรงกับ Master"};
const approvalBlockers={RECEIPT_REVIEW:"พบทะเบียนรับเงินที่ไม่ตรงกับออเดอร์หรือยังตรวจไม่ครบ",TENANT_INACTIVE:"ร้านยังไม่พร้อมใช้งาน",OWNER_REVOKED:"บัญชี Owner ไม่ตรงกับคำขอ",CONSENT_INVALID:"ยังไม่มีคำขอที่ตรวจสอบได้",OFFER_CHANGED:"เงื่อนไขหรือราคาไม่ตรงกับข้อเสนอปัจจุบัน",LEGACY_OBLIGATIONS:"มีทะเบียนภาระทางการเงินเดิมที่ต้องตรวจ",INDEPENDENT_HOLD:"มีเงื่อนไขระงับสิทธิ์อื่น",LEGACY_EXPIRY_REVIEW:"ต้องตรวจวันสิ้นสุดสมาชิกเดิม",SALES_REVIEW:"ข้อมูลยอดขายหรือหลักฐานรับเงินยังไม่ครบ",COLLECTION_NOT_READY:"ช่องทางรับเงิน M7 ยังไม่พร้อม",ALREADY_ADOPTED:"พบข้อมูลการรับเงื่อนไขใหม่เดิม"};
const flags=["sourceCertified","activationReady","canIssueRealInvoice","canApplyServiceCredit","canReleaseTenant","writesPerformed"];
const count=x=>Number.isSafeInteger(x)&&x>=0;
function validate(d,tenantId){
 if(d?.ok!==true||d.tenantId!==tenantId||d.mode!=="native_adoption_preflight"||flags.some(k=>d[k]!==false)||
 typeof d.pricingAvailable!=="boolean"||typeof d.historyTruncated!=="boolean"||
 !Object.keys(fields).concat(["legacyObligationReviewRequired","separateHold"]).every(k=>typeof d.checks?.[k]==="boolean")||
 !["bank_transfer","stripe","legacy"].includes(d.receiver?.method)||
 !["configured","promptPayReady","accountConfirmed","bankCollectionReady"].every(k=>typeof d.receiver[k]==="boolean")||
 !count(d.receiver.connectedDevices)||(!d.historyTruncated&&!["rowsRead","invalidPaidRows","excludedBefore","excludedFuture"].every(k=>count(d.sales?.[k]))))throw Error("M7_PREFLIGHT_UNVERIFIED");
 if(d.salesProvenance!=null&&(!["paidRows","excludedBefore","excludedFuture","testStripe","cashAttested","bankAttested","legacyProviderRecorded","unattributed","invalid","financialReview"].every(k=>count(d.salesProvenance[k]))||typeof d.salesProvenance.historyTruncated!=="boolean"||d.salesProvenance.sourceCertified!==false||d.salesProvenance.canIssueRealInvoice!==false))throw Error("M7_PROVENANCE_UNVERIFIED");
 if(d.approvalPrerequisites!=null&&(!Array.isArray(d.approvalPrerequisites.blockers)||
  d.approvalPrerequisites.blockers.some(k=>!Object.hasOwn(approvalBlockers,k))||
  d.approvalPrerequisites.operationalActivationEnabled!==false||d.approvalPrerequisites.realApprovalAllowed!==false))throw Error("M7_APPROVAL_UNVERIFIED");
 if(d.receiptEvidence!=null&&(!["recorded","matched","invalid","reviewRequired","missingOrder","orderChanged"].every(k=>count(d.receiptEvidence[k]))||typeof d.receiptEvidence.historyTruncated!=="boolean"||d.receiptEvidence.bankAuthenticated!==false))throw Error("M7_RECEIPTS_UNVERIFIED");
 return d;
}
export function M7NativeAdoptionPreflight({tenantId}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const seq=useRef(0);useEffect(()=>()=>{seq.current++},[tenantId]);
 async function run(){
  const id=++seq.current;setBusy(true);setFailed(false);setData(null);
  try{const {data:d}=await httpsCallable(functions,"getPlatformM7NativeAdoptionPreflight")({tenantId});
   const result=validate(d,tenantId);if(seq.current===id)setData(result);
  }catch{if(seq.current===id)setFailed(true);}
  finally{if(seq.current===id)setBusy(false);}
 }
 const row=(label,ok)=><div key={label} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}><span>{label}</span><strong style={{whiteSpace:"nowrap"}}><i className={"bi "+(ok?"bi-check-circle":"bi-exclamation-circle")} aria-hidden="true"/> {ok?"พร้อม":"ต้องตรวจ"}</strong></div>;
 return <section className="report-membership-terms" data-m7-native-preflight>
  <h4>ความพร้อมก่อนเปิดใช้ M7</h4>
  <button type="button" className="btn btn-sm" disabled={busy} onClick={run}><i className="bi bi-search" aria-hidden="true"/> {busy?"กำลังตรวจสอบ…":"ตรวจความพร้อมร้านและบัญชีรับเงิน"}</button>
  {failed?<p role="alert">ยังตรวจสอบความพร้อมไม่ได้ กรุณาลองใหม่</p>:null}
  {data?.tenantId===tenantId?<div role="status" style={{display:"grid",gap:8,minWidth:0}}>
   {row("ราคา Master",data.pricingAvailable)}
   {Object.entries(fields).map(([k,label])=>row(label,data.checks[k]))}
   {row("ไม่พบทะเบียนภาระเดิมที่ต้องตรวจ",!data.checks.legacyObligationReviewRequired)}
   {row("ไม่พบการระงับสิทธิ์อื่น",!data.checks.separateHold)}
   {row("บัญชีรับเงิน Platform",data.receiver.configured)}
   {row("PromptPay",data.receiver.promptPayReady)}
   {row("ยืนยันบัญชี PG Connect",data.receiver.accountConfirmed)}
   <p>ช่องทาง: {data.receiver.method==="bank_transfer"?"โอนเงิน":data.receiver.method==="stripe"?"Stripe":"ระบบเดิม"} · PG Connect ส่วนกลาง: {data.receiver.connectedDevices} เครื่อง</p>
   {data.historyTruncated?<p>ยอดขายเกินขอบเขตตรวจสอบ 5,000 รายการ</p>:<p>ตรวจออเดอร์ {data.sales.rowsRead} รายการ · ข้อมูลชำระแล้วผิดรูปแบบ {data.sales.invalidPaidRows} รายการ · ก่อนวันเริ่มสมมติ {data.sales.excludedBefore} รายการ</p>}
   {data.salesProvenance?<div className="report-membership-terms-grid" data-m7-sales-provenance>
    <div><span>ยอดขาย Delivery ที่บันทึกว่าชำระแล้ว</span><strong>{data.salesProvenance.paidRows} รายการ</strong></div>
    <div><span>Stripe TEST (ไม่นำไปเรียกเก็บ)</span><strong>{data.salesProvenance.testStripe} รายการ</strong></div>
    <div><span>Cashier ยืนยันเงินสด / เงินโอน</span><strong>{data.salesProvenance.cashAttested} / {data.salesProvenance.bankAttested}</strong></div>
    <div><span>ก่อนวันเริ่มเงื่อนไขใหม่</span><strong>{data.salesProvenance.excludedBefore} รายการ</strong></div>
    <div><span>ต้องตรวจหลักฐานหรือรายการปรับปรุง</span><strong>{data.salesProvenance.unattributed+data.salesProvenance.invalid+data.salesProvenance.financialReview+data.salesProvenance.legacyProviderRecorded} รายการ</strong></div>
    {data.salesProvenance.historyTruncated?<p>ข้อมูลเกินขอบเขตตรวจสอบหลักฐาน ยังสรุปไม่ได้</p>:null}
   </div>:null}
   {data.receiptEvidence?<div className="report-membership-terms-grid" data-m7-receipt-evidence>
    <div><span>ทะเบียนรับเงิน Delivery</span><strong>{data.receiptEvidence.recorded} รายการ</strong></div>
    <div><span>ยอดตรงกับทะเบียนรับเงิน</span><strong>{data.receiptEvidence.matched} รายการ</strong></div>
    <div><span>ยอดเปลี่ยน / ออเดอร์หาย / ต้องตรวจ</span><strong>{data.receiptEvidence.orderChanged+data.receiptEvidence.missingOrder+data.receiptEvidence.invalid+data.receiptEvidence.reviewRequired} รายการ</strong></div>
    {data.receiptEvidence.historyTruncated?<p>ทะเบียนรับเงินเกินขอบเขตตรวจสอบ</p>:null}
    <p>ทะเบียนนี้บันทึก ณ เวลาที่ Cashier ยืนยันรับเงิน ไม่ใช่หลักฐานยืนยันจากธนาคาร</p>
   </div>:null}
   {data.approvalPrerequisites?<div className="report-membership-terms" data-m7-approval-blockers>
    <h4>เงื่อนไขก่อนอนุมัติสมาชิก</h4>
    {data.approvalPrerequisites.blockers.length?data.approvalPrerequisites.blockers.map(k=><div key={k} style={{display:"flex",alignItems:"flex-start",gap:8}}><i className="bi bi-exclamation-circle" aria-hidden="true"/><span>{approvalBlockers[k]}</span></div>):<p>ผ่านเงื่อนไขตรวจสอบร้านเบื้องต้น</p>}
    <p>ระบบออก Invoice และรับชำระ M7 จริงยังไม่เปิดใช้งาน จึงยังอนุมัติสมาชิกไม่ได้</p>
   </div>:null}
   <p>ผลตรวจเบื้องต้น ไม่ใช่การอนุมัติสมาชิกหรือยืนยันเงินเข้า และยังไม่อนุญาตให้เริ่มเรียกเก็บเงิน</p>
  </div>:null}
 </section>;
}
