import {useCallback,useEffect,useMemo,useState} from "react";
import {readMerchantCompanionObserver} from "@/data/merchantCompanionObserverApi";
import "@/ui/payment-companion.css";
import {groupCompanionObservations} from "../utils/companionObservationGrouping.mjs";

// Read-only owner observer. This does not pair, unlink, approve, release or
// settle orders. Raw PG Notify messages are read from the tenant-scoped outbox.
const money = cents => new Intl.NumberFormat("th-TH", {minimumFractionDigits:2, maximumFractionDigits:2}).format(Number(cents)/100);

const bangkokDate = value => {
  if(!value)return "ยังไม่มีข้อมูล";
  const raw=String(value).trim().replace(" ","T");
  const date=new Date(/(Z|[+-]\d\d:\d\d)$/.test(raw)?raw:raw+"Z");
  return Number.isNaN(date.getTime()) ? "รอตรวจสอบเวลา" : new Intl.DateTimeFormat("th-TH",{
    timeZone:"Asia/Bangkok",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,
  }).format(date);
};

// Signed difference is order creation minus bank time; negative is AFTER order.
const companionTimeLabel = value => {
 if(value == null || value === "" || !Number.isFinite(Number(value))) return "ไม่มีข้อมูลเวลา";
 const delta=Number(value);
 return delta===0?"ตรงกับเวลาสร้างออเดอร์":`โอน${delta<0?"หลัง":"ก่อน"}ออเดอร์ ${Math.abs(delta)} วินาที`;
};
const companionSourceLabel = source => ({
 line_scb_connect:"LINE SCB Connect",
}[source] || (source ? String(source).replaceAll("_"," ") : "ไม่ทราบแหล่งข้อมูล"));

export function PaymentCompanionObserverCard({isOwner=false}) {
 const [devices,setDevices]=useState([]);
 const [notices,setNotices]=useState([]);
 const [matches,setMatches]=useState([]);
 const [matchStatus,setMatchStatus]=useState("unavailable");
 const [receiverConfig,setReceiverConfig]=useState({enabled:false,autoKitchenUAT:false,autoVisionUAT:false});
 const [lkEvents,setLkEvents]=useState([]);
 const [lkAvailable,setLkAvailable]=useState(true);
 const [lkError,setLkError]=useState(false);
 const [loading,setLoading]=useState(true);
 const [loaded,setLoaded]=useState(false);
 const [error,setError]=useState("");
 const busy=false;
 const reload=useCallback(async()=>{
  if(!isOwner)return;
  setLoading(true);
  try {
   const {deviceResponse,noticeResponse,matchResponse,receiverResponse,lkResponse}=await readMerchantCompanionObserver();
   setDevices(Array.isArray(deviceResponse.data?.devices)?deviceResponse.data.devices:[]);
   setNotices(Array.isArray(noticeResponse.data?.items)?noticeResponse.data.items:[]);
   setMatches(Array.isArray(matchResponse.data?.items)?matchResponse.data.items:[]);
   setMatchStatus(matchResponse.data?.source||"unavailable");
   setReceiverConfig({enabled:receiverResponse.data?.enabled===true,autoKitchenUAT:receiverResponse.data?.autoKitchenUAT===true,autoVisionUAT:receiverResponse.data?.autoVisionUAT===true});
   if(lkResponse){
    setLkEvents(Array.isArray(lkResponse.data?.items)?lkResponse.data.items:[]);
    setLkAvailable(lkResponse.data?.available!==false);
    setLkError(false);
   }else{
    setLkError(true);
   }
   setError("");
  }catch{
   setError("อ่านข้อมูลจาก PG Connect ไม่สำเร็จ กรุณารีเฟรช");
   setLkError(true);setMatchStatus("unavailable");
  }finally{setLoading(false);setLoaded(true);}
 },[isOwner]);
 useEffect(()=>{if(isOwner)void reload();},[isOwner,reload]);
 useEffect(()=>{
  if(!isOwner)return undefined;
  const timer=window.setInterval(()=>{
   const container=document.querySelector('[data-admin-card-key="companion-observer"]');
   if(document.visibilityState==="visible"&&container&&!container.classList.contains("admin-card-collapsed")&&!loading)void reload();
  },15000);
  return()=>window.clearInterval(timer);
 },[isOwner,loading,reload]);
 const groupedNotices=useMemo(()=>groupCompanionObservations(notices),[notices]);
 if(!isOwner)return null;
 const activeCount=devices.filter(device=>device.enabled).length;
 const lastNotice=notices.length?notices[0]:null;
 const duplicateGroups=groupedNotices.filter(row=>row.possibleDuplicate).length;
 const metrics=[
  {label:"แจ้งเตือนที่บันทึก",value:notices.length,icon:"bell",tone:"green",hint:"รายการ Android ล่าสุด สูงสุด 50 ข้อความ"},
  {label:"กลุ่มสำหรับตรวจสอบ",value:groupedNotices.length,icon:"collection",tone:"blue",hint:"จัดกลุ่มเพื่อแสดงผลเท่านั้น"},
  {label:"กลุ่มที่อาจซ้ำ",value:duplicateGroups,icon:"exclamation-triangle",tone:"amber",hint:"อาจเป็นคนละรายการเงินจริง"},
  {label:"อุปกรณ์ที่เปิดใช้งาน",value:activeCount+"/3",icon:"phone",tone:"violet",hint:"สถานะสิทธิ์ ไม่ใช่ออนไลน์สด"},
 ];
 const pendingBankNoticeText=row=>{
  if(row.status==="time_precision_review")
   return "พบแจ้งเงินเข้ายอดตรงในนาทีเดียวกับคำสั่งซื้อ แต่เวลา LINE ไม่มีวินาทีที่แน่ชัด • ต้องให้แคชเชียร์ตรวจหลักฐานก่อน ไม่อนุมัติอัตโนมัติ";
  if(row.status==="candidate")
   return "พบรายการแจ้งเงินเข้ายอดและเวลาตรงเบื้องต้น • ยังไม่ยืนยันชำระ โปรดตรวจบัญชีผู้รับ เวลา และความซ้ำ";
  if(row.status==="ambiguous")
   return "พบรายการแจ้งเงินเข้าที่อาจตรงกันหลายรายการ • ต้องให้แคชเชียร์ตรวจสอบ ไม่อนุมัติอัตโนมัติ";
  return "ยังไม่พบรายการแจ้งเงินเข้าจาก LINE/Android ที่ตรงยอดและช่วงเวลา • ยังยืนยันการรับเงินไม่ได้";
 };
 const autoOCRText=review=>{
  switch(review?.status){
   case "matched_unverified":return "Google Vision OCR: ยอด บัญชี และเวลาตรงกับรายการเงินเข้าเพียงรายการเดียว • ส่งแจ้งแคชเชียร์/ครัวแล้ว";
   case "ambiguous":return "มีหลายรายการที่อาจตรงกัน ต้องตรวจสอบก่อนดำเนินการ";
   case "ocr_incomplete":return "Google Vision อ่านยอด บัญชี หรือเวลาในสลิปไม่ครบ ต้องตรวจสอบด้วยคน";
   case "amount_mismatch":return "ยอดเงินในสลิปไม่ตรงกับยอดในคำสั่งซื้อ";
   case "slip_time_or_account_invalid":return "เวลาโอนหรือบัญชีในสลิปไม่อยู่ในเงื่อนไขที่ตรวจได้";
   case "no_match":return "อ่านข้อความจากสลิปได้ แต่ยังไม่พบรายการเงินเข้าที่ตรงกัน";
   default:
    if(!review)return receiverConfig.enabled
     ?receiverConfig.autoKitchenUAT
      ?"กำลังตรวจเงื่อนไขรายการเงินเข้าและบัญชีที่ผูกไว้ • ไม่ต้องรอผล OCR"
      :"การปล่อยครัวอัตโนมัติยังไม่เปิดในระบบนี้ • ตรวจสอบด้วยคน"
     :!receiverConfig.autoVisionUAT
      ?"ยังไม่มีผล OCR และระบบตรวจ OCR อัตโนมัติยังไม่เปิดในสภาพแวดล้อมนี้"
      :"ยังไม่มีผล OCR ที่ตรวจสำเร็จ • ตรวจสลิปและหลักฐานรายการเงินจริงก่อนยืนยัน";
    return "ยังไม่มีผลตรวจ OCR ที่ยืนยันเงื่อนไขครบ • ต้องตรวจสอบด้วยคน";
  }
 };
 return <div className="payment-companion-observer" data-companion-observer-readonly>
  {error?<div className="payment-companion-error" role="alert">{error}</div>:null}
     <div className="payment-companion-dashboard" data-companion-dashboard>
      <section className="payment-companion-overview" aria-label="ภาพรวมการแจ้งเงินเข้า">
       <div className="payment-companion-overview-hero">
        <div className="payment-companion-overview-heading">
         <span className="payment-companion-overview-hero-icon" aria-hidden="true"><i className="bi bi-activity"/></span>
         <div><span className="payment-companion-overline">PAYMENT OBSERVER · ANDROID</span>
          <h3>ภาพรวมการแจ้งเงินเข้า</h3>
          <p>ติดตามข้อความที่อุปกรณ์รับได้ เพื่อใช้ประกอบการตรวจสอบของร้านค้า</p>
         </div>
        </div>
        <span className="payment-companion-overview-status"><i className="bi bi-shield-lock" aria-hidden="true"/> ข้อมูลรอตรวจสอบ</span>
       </div>
       <div className="payment-companion-metrics" role="list" aria-label="สรุปข้อมูลแจ้งเตือน">
        {metrics.map(metric=><div className={"payment-companion-metric is-"+metric.tone} role="listitem" key={metric.label}>
         <span className="payment-companion-metric-icon" aria-hidden="true"><i className={"bi bi-"+metric.icon}/></span>
         <span className="payment-companion-metric-label">{metric.label}</span>
         <strong className="payment-companion-metric-number">{loading&&!loaded?"—":metric.value}</strong>
         <small className="payment-companion-metric-hint">{metric.hint}</small>
        </div>)}
       </div>
       <div className="payment-companion-overview-bottom">
        <span><i className="bi bi-clock-history" aria-hidden="true"/> รับแจ้งล่าสุด: <strong>{bangkokDate(lastNotice?.receivedUTC)}</strong></span>
        <span><i className="bi bi-info-circle" aria-hidden="true"/> แสดงข้อมูลล่าสุดสูงสุด 50 การแจ้งเตือน ไม่ใช่ยอดเงินที่ธนาคารยืนยัน</span>
       </div>
      </section>
      <section className="payment-companion-panel payment-companion-activity" aria-label="ประวัติแจ้งเงินเข้า">
       <div className="payment-companion-section-heading">
        <div className="payment-companion-section-title"><i className="bi bi-clock-history" aria-hidden="true"/>
         <div><strong>ประวัติแจ้งเงินเข้า</strong><small>รายการล่าสุดจาก Android · อัปเดตอัตโนมัติทุก 15 วินาทีเมื่อเปิดส่วนนี้</small></div>
        </div>
        <div className="payment-companion-activity-actions">
         <span className="payment-companion-activity-count">{groupedNotices.length} กลุ่ม</span>
         <button type="button" className="btn btn-sm payment-companion-refresh"
          onClick={()=>void reload()} disabled={loading||busy} aria-label="รีเฟรชประวัติแจ้งเงินเข้า">
          <i className="bi bi-arrow-clockwise" aria-hidden="true"/> {loading?"กำลังโหลด…":"รีเฟรช"}
         </button>
        </div>
       </div>
       {loading&&!loaded?<div className="payment-companion-empty" role="status">กำลังโหลดประวัติแจ้งเงินเข้า…</div>:
       groupedNotices.length===0?<div className="payment-companion-empty" role="status"><i className="bi bi-inbox" aria-hidden="true"/>
        <div><strong>ยังไม่มีรายการแจ้งเงินเข้า</strong><small>เมื่อ Android ส่งข้อมูลสำเร็จ รายการจะปรากฏที่นี่</small></div>
       </div>:<>
        <div className="payment-companion-history-scroll" role="region"
          aria-label="เลื่อนดูประวัติแจ้งเงินเข้า" tabIndex={0}>
         <div className="payment-companion-history-head" aria-hidden="true">
          <span>ข้อมูลแจ้งเตือน</span><span>เวลาธนาคาร / Android</span><span>อุปกรณ์ / บัญชี</span><span>สถานะ</span>
         </div>
         <ul className="payment-companion-notice-list">
         {groupedNotices.map(item=><li key={item.id} className={"payment-companion-notice"+(item.possibleDuplicate?" is-duplicate":"")}>
          <div className="payment-companion-history-amount">
           <span className="payment-companion-notice-icon" aria-hidden="true"><i className="bi bi-arrow-down-left"/></span>
           <div className="payment-companion-notice-info"><strong>+{money(item.amountSatang)} บาท</strong>
            <small>ระบบรับเมื่อ {bangkokDate(item.receivedUTC)}</small></div>
          </div>
          <div className="payment-companion-history-data">
           <small className="payment-companion-mobile-label">{item.timeBasis==="device_observed_only"?"เวลา Android รับ":"เวลาแจ้งเงินเข้า"}</small>
           <strong>{bangkokDate(item.timeBasis==="device_observed_only"?item.deviceObservedUTC:item.bankTimeUTC)}</strong>
           {item.timeBasis==="device_observed_only"&&<small>ข้อความ LINE ถูกตัด · ไม่ทราบเวลาโอนธนาคาร</small>}
          </div>
          <div className="payment-companion-history-data payment-companion-history-device"><small className="payment-companion-mobile-label">อุปกรณ์ / บัญชี</small><strong>{item.deviceLabel}</strong><small>{item.receiverSuffix}</small></div>
          <div className="payment-companion-history-state">
           <span className={"payment-companion-unverified"+(item.possibleDuplicate?" is-possible-duplicate":item.cashierConfirmedCount===1?" is-cashier-confirmed":"")}>
            {item.possibleDuplicate?"อาจเป็นรายการซ้ำ":item.cashierConfirmedCount===1?"ยืนยันการชำระแล้ว":"รอตรวจสอบ"}</span>
           {item.possibleDuplicate&&item.cashierConfirmedCount>0?<small>แคชเชียร์ยืนยัน {item.cashierConfirmedCount}/{item.notificationCount} ข้อความ</small>:null}
           {item.possibleDuplicate?<small>{item.notificationCount} ข้อความที่มีข้อมูลตรงกัน</small>:null}
          </div>
          {item.possibleDuplicate?<p className="payment-companion-duplicate-note"><i className="bi bi-exclamation-circle" aria-hidden="true"/>
           อาจเป็นรายการซ้ำหรือเงินเข้าคนละครั้ง ต้องตรวจสอบกับธนาคาร</p>:null}
         </li>)}
         </ul>
        </div>
        <div className="payment-companion-footnote"><i className="bi bi-info-circle" aria-hidden="true"/>
         <span>การจัดกลุ่มใช้เพื่อให้อ่านง่าย ไม่ได้ลบข้อความต้นทางหรือยืนยันจำนวนธุรกรรมจริง และไม่ทำให้คำสั่งซื้อเปลี่ยนเป็นชำระแล้ว สีเขียวแสดงผลการยืนยันรับเงินของแคชเชียร์ที่เชื่อมโยงกับรายการนี้เท่านั้น</span>
        </div>
        {notices.length>=50?<p className="payment-companion-list-limit">แสดงข้อมูลครบ 50 การแจ้งเตือนล่าสุด หากมีข้อมูลเก่ากว่านี้จะไม่อยู่ในรายการที่แสดง</p>:null}
       </>}
      </section>
     </div>

  <section className="payment-companion-panel payment-companion-lkshop-compare" aria-label="เปรียบเทียบรายการแจ้งเตือนกับ PG Notify">
   <div className="payment-companion-section-heading">
    <div className="payment-companion-section-title"><i className="bi bi-chat-left-text" aria-hidden="true"/>
     <div><strong>รายการแจ้งเตือนที่ส่งเข้า PG Notify</strong>
      <small>ดูเนื้อหาที่ระบบบันทึกให้ห้องแอดมิน แคชเชียร์ และครัว เพื่อเทียบกับเวลาและยอดแจ้งเข้าจาก Android</small></div>
    </div>
    <span className="payment-companion-count">{lkError?"อ่านข้อมูลไม่ได้":lkEvents.length+" รายการ"}</span>
   </div>
   <p className="payment-companion-footnote" role="note"><i className="bi bi-info-circle" aria-hidden="true"/>
    <span>เป็นประวัติที่ระบบส่งเข้าห้อง PG Notify ไม่ใช่หลักฐานว่าพนักงานเปิดอ่านหรือธนาคารยืนยันเงินจริง ·
    แสดงสูงสุด 30 รายการล่าสุด · การแจ้งเงินเข้าดิบกับข้อความปล่อยครัวเป็นคนละเหตุการณ์ และไม่จับคู่ตามยอดเพียงอย่างเดียว</span>
   </p>
   {lkError?<div className="payment-companion-empty" role="status">ยังโหลดประวัติ PG Notify ไม่ได้ · ไม่ได้หมายความว่าไม่ได้ส่งข้อความ</div>:
    !lkAvailable?<div className="payment-companion-empty" role="status">ยังไม่ได้เปิดใช้ระบบแจ้งเตือน PG Notify บนเซิร์ฟเวอร์นี้</div>:
    !lkEvents.length?<div className="payment-companion-empty" role="status">ยังไม่มีข้อความแจ้งเงินเข้าที่ส่งเข้า PG Notify สำหรับร้านนี้</div>:
    <div className="payment-companion-lkshop-list" role="list">{lkEvents.map(item=>
     <div className="payment-companion-lkshop-row" role="listitem" key={item.id}>
      <div className="payment-companion-lkshop-row-head">
       <strong><i className={"bi bi-"+(item.kind==="kitchen"?"egg-fried":"bell")} aria-hidden="true"/> {item.kind==="kitchen"?"ปล่อยครัวจากแจ้งเงินเข้า":"ข้อมูลแจ้งเงินเข้าดิบ"}</strong>
       <span>{bangkokDate(item.createdUTC)}</span>
      </div>
      <div className="payment-companion-lkshop-row-meta">
       <span><i className="bi bi-people" aria-hidden="true"/> {({admin_store:"แอดมินร้าน",cashier_delivery:"แคชเชียร์",kitchen_delivery:"ครัว"})[item.purpose]||"ห้องแจ้งเตือน"}</span>
       <span><i className="bi bi-phone" aria-hidden="true"/> {item.recipientDevices||0} อุปกรณ์</span>
       <span><i className="bi bi-send" aria-hidden="true"/> ส่ง Push ไปยังผู้ให้บริการ {item.pushSent==null?"ไม่ทราบ":item.pushSent} อุปกรณ์</span>
      </div>
      <details className="payment-companion-lkshop-message">
       <summary>อ่านข้อความฉบับที่ส่งเข้า PG Notify</summary>
       <p>{item.body}</p>
      </details>
      {item.target?<a className="payment-companion-lkshop-link" href={item.target} target="_blank" rel="noopener noreferrer">
       <i className="bi bi-box-arrow-up-right" aria-hidden="true"/> ลิงก์ปลายทางที่บันทึกไว้</a>:null}
     </div>
    )}</div>}
  </section>
  <section className="payment-companion-panel payment-companion-match-panel payment-companion-observer-matches"
   data-companion-matches aria-label="รายการรอจับคู่ยอดเงินเข้า">
   <div className="payment-companion-section-heading">
    <div className="payment-companion-section-title"><i className="bi bi-intersect" aria-hidden="true"/>
     <div><strong>รายการจับคู่เพื่อประกอบการตรวจสอบ</strong><small>อ่านอย่างเดียว · ยอด เวลา บัญชี และสลิปต้องผ่านเงื่อนไข · ไม่ยืนยัน Paid อัตโนมัติ</small></div>
    </div>
    <span className="payment-companion-count">{matches.filter(row=>row.kitchenRelease?.status==="admitted_unverified").length} รายการปล่อยครัวแล้ว</span>
   </div>
      {matchStatus==="unavailable"?<div className="payment-companion-empty" role="status">ยังอ่านผลเสนอจับคู่ไม่ได้ กรุณาตรวจสอบการเชื่อมต่อ</div>:
       matches.length===0?<div className="payment-companion-empty" role="status">ยังไม่มีคำสั่งซื้อพร้อมหลักฐานที่รอจับคู่</div>:
       <ul className="payment-companion-notice-list">
        {matches.map(row=>{
         const released=row.kitchenRelease?.status==="admitted_unverified";
         const ocrMatched=row.autoOCRReview?.status==="matched_unverified";
         const reviewLabel= released?"รอตรวจสอบการชำระ":
          ocrMatched?"OCR ตรงกับข้อมูลเงินเข้า":
          row.status==="candidate"?
           (!receiverConfig.enabled?"ยอดตรง • ยังไม่เปิดปล่อยครัวอัตโนมัติ":
            receiverConfig.autoKitchenUAT?"ยอดตรงเบื้องต้น • ตรวจเงื่อนไขปล่อยครัว (ไม่ต้องรอ OCR)":
             "ยอดตรงเบื้องต้น • ระบบปล่อยครัวอัตโนมัติยังไม่เปิด"):
          row.status==="ambiguous"?"มีหลายรายการที่อาจตรงกัน":
          row.status==="time_precision_review"?"ยอดตรง • ต้องตรวจสอบเวลา":"ยังไม่พบรายการที่เข้าเงื่อนไข";
         return <li key={row.orderId} className="payment-companion-notice payment-companion-match-row">
          <div className="companion-match-header">
           <div className="payment-companion-history-amount">
            <span className="payment-companion-notice-icon"><i className="bi bi-receipt" aria-hidden="true"/></span>
            <div className="payment-companion-notice-info">
             <strong>+{money(row.amountSatang)} บาท</strong>
             <small>บิล {row.orderId}</small>
             <small><i className="bi bi-clock" aria-hidden="true"/> {bangkokDate(row.orderTimeUTC)}</small>
            </div>
           </div>
           <span className="payment-companion-unverified companion-match-badge">{reviewLabel}</span>
          </div>
          <div className="companion-match-status-grid">
           <div className="companion-match-status is-awaiting">
            <i className="bi bi-hourglass-split" aria-hidden="true"/>
            <div><small>สถานะการชำระเงิน</small><strong>ยังไม่ยืนยัน</strong></div>
           </div>
           <div className={"companion-match-status "+(released?"is-released":"is-pending")}>
            <i className={"bi "+(released?"bi-check-circle":"bi-clock")} aria-hidden="true"/>
            <div><small>สถานะการส่งเข้าครัว (LINE/Android)</small><strong>{released?"ปล่อยครัวแล้ว":"ยังไม่พบการปล่อยครัวจากแจ้งเงินเข้า"}</strong></div>
           </div>
          </div>
          {released?
           <div className="companion-match-details" role="status" data-companion-auto-kitchen>
            <strong className="companion-match-detail-title"><i className="bi bi-info-circle" aria-hidden="true"/> รายละเอียดการจับคู่</strong>
            <dl className="companion-match-facts">
             <div><dt>แหล่งข้อมูล</dt><dd>{companionSourceLabel(row.kitchenRelease.source)}</dd></div>
             <div><dt>{row.kitchenRelease.timeBasis==="device_observed_only"?"เวลารับ Android หลังสร้างออเดอร์":row.kitchenRelease.timeBasis==="device_observed_same_bank_minute"?"เวลารับแจ้งหลังสร้างออเดอร์":"ความต่างเวลา"}</dt><dd>{row.kitchenRelease.timeBasis==="device_observed_only"?Math.abs(row.kitchenRelease.timeDifferenceSeconds)+" วินาที (ข้อความ LINE ถูกตัด ไม่ใช่เวลาธนาคาร)":row.kitchenRelease.timeBasis==="device_observed_same_bank_minute"?Math.abs(row.kitchenRelease.timeDifferenceSeconds)+" วินาที (LINE ระบุเพียงนาที)":companionTimeLabel(row.kitchenRelease.timeDifferenceSeconds)}</dd></div>
             <div><dt>สลิปต้นฉบับ</dt><dd>{row.hasSlip?"มีสลิปสำหรับตรวจสอบย้อนหลัง":"ยังไม่มีสลิปแนบ"}</dd></div>
            </dl>
            <div className="companion-match-caution"><i className="bi bi-shield-exclamation" aria-hidden="true"/><span>อนุญาตให้ครัวเริ่มงานจากรายการแจ้งเงินเข้าแล้ว แต่ยังไม่ใช่หลักฐานธนาคารยืนยันยอด</span></div>
           </div>:
           <div className="companion-match-details payment-companion-inspect-result" role="status"
            data-companion-auto-vision data-companion-review-mode={!row.hasSlip&&!row.autoOCRReview?"notification":"slip"}>
            <strong>{!row.hasSlip && !row.autoOCRReview
             ?pendingBankNoticeText(row):autoOCRText(row.autoOCRReview)}</strong>
            {!row.hasSlip && !row.autoOCRReview ? <>
             <small>ยังไม่มีสลิปของออเดอร์นี้ จึงไม่มีผล OCR ให้ตรวจ • ตรวจสอบรายการแจ้งเงินเข้าและหลักฐานธนาคารจริง</small>
             <small>หากไม่พบการจับคู่หลัง QR ครบ 5 นาที ลูกค้าสามารถแนบสลิปต้นฉบับของการโอนเดิมเพื่อให้แคชเชียร์ตรวจได้ (ไม่ต้องโอนซ้ำ)</small>
            </> : null}
            {ocrMatched?<dl className="companion-match-facts">
             <div><dt>ยอดที่ OCR อ่าน</dt><dd>{money(row.autoOCRReview.amountSatang)} บาท</dd></div>
             <div><dt>ผู้รับ</dt><dd>{row.autoOCRReview.recipientSuffix}</dd></div>
             <div><dt>ความต่างเวลา</dt><dd>{row.autoOCRReview.timeDifferenceSeconds} วินาที</dd></div>
            </dl>:null}
            <div className="companion-match-caution"><i className="bi bi-shield-exclamation" aria-hidden="true"/><span>{!row.hasSlip && !row.autoOCRReview
             ?"ข้อมูล LINE/Android เป็นเพียงรายการแจ้งเข้า ไม่ใช่หลักฐานยืนยันจากธนาคาร"
             :"ผล OCR เป็นข้อมูลประกอบ ไม่ใช่การยืนยันธุรกรรมจากธนาคาร"}</span></div>
           </div>}
         </li>;
        })}
       </ul>}
  </section>
 </div>;
}
