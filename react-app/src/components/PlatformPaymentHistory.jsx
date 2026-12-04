import { useCallback, useEffect, useRef, useState } from "react";
import { getPlatformM7PaymentHistory } from "@/data/platformTenantService";
import { DynamicField } from "./DynamicField";
import "@/ui/dynamic-field.css";
import "@/ui/platform-payment-history.css";

const statuses=[
  ["all","ทั้งหมด"],["verified","ชำระสำเร็จ"],["pending","รอชำระ"],
  ["canceled","ยกเลิก"],["expired","หมดอายุ"],["failed","ไม่สำเร็จ"],["needs_review","ต้องตรวจสอบ"]
];
const money=cents=>Number.isSafeInteger(cents)?new Intl.NumberFormat("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2}).format(cents/100)+" ฿":"—";
const when=date=>{
 const d=new Date(date||"");
 return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("th-TH",{timeZone:"Asia/Bangkok",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(d);
};
const channelLabel={stripe_promptpay:"Stripe Sandbox",line_companion:"LINE ผ่าน PG Connect",superadmin_manual:"โอนเงิน · Superadmin ตรวจสอบ",legacy_slip:"โอนเงิน · หลักฐานเดิม"};
const stateLabel={verified:"ชำระสำเร็จ",checkout_ready:"รอชำระ",reserved:"เตรียมชำระ",canceled:"ยกเลิกแล้ว",expired:"หมดอายุ",failed:"ไม่สำเร็จ",needs_review:"ต้องตรวจสอบ"};
const kindLabel={monthly:"ค่าบริการ Platform",yearly:"ค่าบริการ Platform รายปี",delivery_daily:"ส่วนแบ่ง Delivery รายวัน"};
export function PlatformPaymentHistory({tenantId,refreshVersion=0}){
 const [filter,setFilter]=useState("all");
 const [kind,setKind]=useState("all");
 const [revision,setRevision]=useState(0);
 const tableScrollRef=useRef(null);
 const dragRef=useRef(null);
 // The table is a native continuous horizontal scroller on touch devices.
 // Desktop/device emulation can drag the content with a mouse pointer too.
 const beginDrag=useCallback(event=>{
  if(event.pointerType!=="mouse"||event.button!==0)return;
  const el=tableScrollRef.current;
  if(!el||el.scrollWidth<=el.clientWidth)return;
  dragRef.current={x:event.clientX,left:el.scrollLeft,pointerId:event.pointerId,moved:false};
  event.currentTarget.setPointerCapture?.(event.pointerId);
 },[]);
 const dragTable=useCallback(event=>{
  const el=tableScrollRef.current,d=dragRef.current;
  if(!el||!d||event.pointerId!==d.pointerId)return;
  const dx=event.clientX-d.x;
  if(Math.abs(dx)>3){
   d.moved=true;
   el.scrollLeft=d.left-dx;
   event.preventDefault();
  }
 },[]);
 const stopDrag=useCallback(event=>{
  if(!dragRef.current||dragRef.current.pointerId!==event.pointerId)return;
  dragRef.current=null;
  if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
 },[]);
 const [data,setData]=useState({status:"loading",items:[],hasMore:false});
 // Chrome Android sometimes routes a swipe to the vertical parent scroller.
 // Explicitly lock a horizontal one-finger gesture to this exact table viewport;
 // never block vertical page scrolling or multi-touch/zoom gestures.
 useEffect(()=>{
  const el=tableScrollRef.current;
  if(!el)return undefined;
  let gesture=null;
  const start=e=>{
   gesture=e.touches.length===1 && el.scrollWidth>el.clientWidth
    ? {x:e.touches[0].clientX,y:e.touches[0].clientY,left:el.scrollLeft,axis:null}:null;
  };
  const move=e=>{
   if(!gesture||e.touches.length!==1)return;
   const dx=e.touches[0].clientX-gesture.x;
   const dy=e.touches[0].clientY-gesture.y;
   if(!gesture.axis && Math.max(Math.abs(dx),Math.abs(dy))>6){
    gesture.axis=Math.abs(dx)>Math.abs(dy)*1.15?"horizontal":"vertical";
   }
   if(gesture.axis!=="horizontal")return;
   if(e.cancelable)e.preventDefault();
   el.scrollLeft=gesture.left-dx;
  };
  const stop=()=>{gesture=null;};
  el.addEventListener("touchstart",start,{passive:true});
  el.addEventListener("touchmove",move,{passive:false});
  el.addEventListener("touchend",stop,{passive:true});
  el.addEventListener("touchcancel",stop,{passive:true});
  return()=>{
   el.removeEventListener("touchstart",start);
   el.removeEventListener("touchmove",move);
   el.removeEventListener("touchend",stop);
   el.removeEventListener("touchcancel",stop);
  };
 },[data.status,data.items.length]);
 const refresh=useCallback(()=>setRevision(x=>x+1),[]);
 useEffect(()=>{
  const controller=new AbortController();
  setData({status:"loading",items:[],hasMore:false});
  getPlatformM7PaymentHistory({tenantId:tenantId||"",kind,status:filter}).then(result=>{
   if(controller.signal.aborted)return;
   if(!Array.isArray(result?.items)||result.source!=="firebase_m7_unified_payment_history"||result.currency!=="THB"||
    result.readOnly!==true||result.settlementSourceAvailable!==false||result.tenantId!==(tenantId||"")||
    typeof result.hasMore!=="boolean"||result.items.some(row=>
     (tenantId&&row.tenantId!==tenantId)||!["checkout_ready","failed","needs_review"].includes(row.status)||
     row.convertedToCredit!==false||![null,0].includes(row.verifiedCents)||
     (row.amountCents!==null&&(!Number.isSafeInteger(row.amountCents)||row.amountCents<0))))
    throw Error("M7_HISTORY_UNVERIFIED");
   setData({status:"ready",items:result.items,hasMore:result.hasMore,scope:JSON.stringify([tenantId,kind,filter,revision,refreshVersion])});
  }).catch(error=>{if(!controller.signal.aborted){console.error("M7_PAYMENT_HISTORY_READ_FAILED",error);setData({status:"error",items:[],hasMore:false,scope:JSON.stringify([tenantId,kind,filter,revision,refreshVersion])});}});
  return()=>controller.abort();
 },[tenantId,kind,filter,revision,refreshVersion]);
 const current=data.scope===JSON.stringify([tenantId,kind,filter,revision,refreshVersion])?data:{...data,status:"loading",items:[]};
 const visible=current.items;
 return <section className="card m7-platform-payment-history" id="tenantShareReviewTitle" data-m7-platform-payment-history>
  <div className="m7-platform-payment-history-head">
   <div><h2><i className="bi bi-clock-history" aria-hidden="true"/> ประวัติการชำระค่าบริการของร้านค้า</h2>
    <p>รายการชำระค่า Platform และส่วนแบ่ง Delivery ทุกช่องทาง (แสดงประวัติทุกช่วงเวลา ไม่ถูกจำกัดโดยตัวกรองยอดขาย)</p></div>
   <button type="button" className="btn btn-sm" onClick={refresh}><i className="bi bi-arrow-clockwise" aria-hidden="true"/> รีเฟรชรายการ</button>
  </div>
  <div className="m7-platform-payment-history-toolbar">
   <div className="m7-platform-payment-history-filter-shell">
    <div className="m7-platform-payment-history-filters" role="group" aria-label="กรองสถานะการชำระ เลื่อนซ้ายขวาเพื่อดูตัวเลือกทั้งหมด" tabIndex={0}>
    {statuses.map(([value,label])=><button key={value} type="button" className={filter===value?"active":""} onClick={()=>setFilter(value)} aria-pressed={filter===value}>{label}</button>)}
    </div>
   </div>
   <DynamicField
    id="m7-payment-history-fee-type"
    label="ประเภทค่าบริการ"
    kind="select"
    value={kind}
    className="m7-platform-payment-history-kind"
   >
    <select id="m7-payment-history-fee-type" value={kind} onChange={e=>setKind(e.target.value)}>
     <option value="all">ทุกประเภท</option>
     <option value="platform">ค่า Platform</option>
     <option value="delivery_daily">ส่วนแบ่งรายวัน</option>
    </select>
   </DynamicField>
  </div>
  {current.status==="loading"?<p className="m7-platform-payment-history-empty">กำลังโหลดประวัติการชำระ…</p>:
   current.status==="error"?<div className="m7-platform-payment-history-empty" role="alert">ไม่สามารถยืนยันประวัติการชำระจากระบบบัญชีได้ กรุณารีเฟรชอีกครั้ง</div>:
   <>
    {current.hasMore?<p className="m7-platform-payment-history-note">แสดงประวัติล่าสุดภายในขอบเขตการอ่าน 200 รายการต่อร้าน โปรดเลือกร้านหรือประเภทค่าบริการเพื่อจำกัดผลลัพธ์</p>:null}
    {visible.length?<div className="m7-platform-payment-history-table-shell">
      <div className="m7-platform-payment-history-table-wrap" ref={tableScrollRef} onPointerDown={beginDrag} onPointerMove={dragTable} onPointerUp={stopDrag} onPointerCancel={stopDrag} role="region" aria-label="ตารางประวัติการชำระค่าบริการ เลื่อนซ้ายขวาเพื่อดูข้อมูลทุกคอลัมน์" tabIndex={0}><table>
     <thead><tr><th>ร้านค้า / ประเภท</th><th>วันที่ทำรายการ</th><th>Invoice / ครั้งที่</th><th>ยอดทำรายการ</th><th>ยอดชำระที่ยืนยันแล้ว</th><th>สถานะการชำระ</th></tr></thead>
     <tbody>{visible.map(item=><tr key={item.paymentId}>
      <td><strong>{item.tenantName}</strong><small>{kindLabel[item.invoiceKind]||item.invoiceKind}</small></td>
      <td>{when(item.createdAt)}</td>
      <td><code title={item.invoiceKey}>{item.invoiceKey?.slice(0,12)}{item.invoiceKey?.length>12?"…":""}</code><small>{channelLabel[item.channel]||"ไม่ทราบช่องทาง"}{item.attemptNo>0?" · ครั้งที่ "+item.attemptNo:""}</small></td>
      <td>{money(item.amountCents)}</td>
      <td className="m7-history-verified-amount">{money(item.verifiedCents)}</td>
      <td><span className={`m7-history-status is-${item.status}`}>{item.status==="verified"&&item.convertedToCredit?"ชำระแล้ว · แปลงเป็นเครดิต":item.legacyStatus==="recorded"?"บันทึกชำระ · ต้องตรวจสอบ":item.legacyStatus==="rejected"?"ปฏิเสธ":stateLabel[item.status]||"ไม่ทราบสถานะ"}</span></td>
     </tr>)}</tbody>
    </table></div>
    <div className="m7-platform-payment-history-swipe-hint"><i className="bi bi-arrow-left-right" aria-hidden="true"/> ปัดหรือลากซ้าย–ขวาเพื่อดูข้อมูลทั้งหมด</div>
   </div>:<p className="m7-platform-payment-history-empty"><i className="bi bi-inbox" aria-hidden="true"/> ไม่พบประวัติการชำระตามตัวกรองที่เลือก</p>}
   </>}
 </section>;
}
