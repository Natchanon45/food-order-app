import {M7NativeAdoptionPreflight} from "@/components/M7NativeAdoptionPreflight";
import {M7PaymentHistoryAudit} from "@/components/M7PaymentHistoryAudit";
import {useEffect,useState} from "react";
import {readOwnMembershipConsent,readPlatformMembershipConsent,submitMembershipConsent,rejectMembershipConsent} from "@/data/m7MembershipConsent";

function useConsent(tenantId,platform,enabled){
 const [state,setState]=useState({scope:"",phase:"idle",data:null});
 const [revision,setRevision]=useState(0);
 const scope=JSON.stringify([tenantId,platform,revision]);
 useEffect(()=>{
  if(!enabled||!tenantId)return;
  let live=true;
  setState({scope,phase:"loading",data:null});
  (platform?readPlatformMembershipConsent(tenantId):readOwnMembershipConsent(tenantId))
   .then(data=>{if(live)setState({scope,phase:"ready",data});})
   .catch(()=>{if(live)setState({scope,phase:"error",data:null});});
  return()=>{live=false;};
 },[scope,tenantId,platform,enabled]);
 return {state:state.scope===scope?state:{phase:"idle",data:null},refresh:()=>setRevision(v=>v+1)};
}
const money=n=>new Intl.NumberFormat("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
function OfferDetails({offer}){
 const p=offer.price;
 return <p>แพ็กเกจ {offer.planCode==="yearly"?"รายปี":"รายเดือน"} · ค่าบริการ {money(offer.planCode==="yearly"?p.annualPrice:p.monthlyPrice)} บาท/{offer.planCode==="yearly"?"ปี":"เดือน"} · เพดาน Delivery {money(p.deliveryThreshold)} บาท · ส่วนแบ่ง {money(p.deliveryShareRate)}% · โควตาตรวจสลิป {p.monthlySlipQuota} ครั้ง/รอบ</p>;
}
function ProposedSchedule({schedule}){
 if(!schedule)return null;
 const date=v=>new Intl.DateTimeFormat("th-TH",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Bangkok"}).format(new Date(v+"T00:00:00+07:00"));
 return <div className="report-membership-terms-grid" data-m7-proposed-schedule>
  <div><span>ตัวอย่างวันเริ่มเงื่อนไขใหม่ (หากอนุมัติวันนี้)</span><strong>{date(schedule.proposedEffectiveOn)}</strong></div>
  <div><span>ทดลองใช้ฟรี</span><strong>{date(schedule.trialStart)} – {date(schedule.trialEnd)}</strong></div>
  <div><span>รอบสมาชิกที่เริ่มคิดค่าบริการรอบแรก</span><strong>{date(schedule.firstPaidDay)} – {date(schedule.firstPaidTermEnd)}</strong></div>
  <div><span>รอบ Delivery แรก</span><strong>{date(schedule.trialStart)} – {date(schedule.firstDeliveryCycleEnd)}</strong></div>
  <p className="report-membership-terms-note">ตัวอย่างเท่านั้น ยังไม่มีการอนุมัติ เรียกเก็บ หรือออก Invoice</p>
 </div>;
}
export function M7OwnerMembershipConsent({tenantId,isOwner,enabled,initialPlan}){
 const {state,refresh}=useConsent(tenantId,false,enabled);
 const [plan,setPlan]=useState(initialPlan==="yearly"||initialPlan==="annual"?"yearly":"monthly");
 const [checked,setChecked]=useState(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const data=state.data,latest=data?.latest,offer=data?.offers.find(x=>x.planCode===plan);
 const disabled=busy||!isOwner||data?.writeEnabled!==true||latest?.status==="pending"||!offer||!checked;
 useEffect(()=>setChecked(false),[offer?.offerDigest]);
 async function submit(){
  if(disabled)return;
  setBusy(true);setMessage("");
  try{await submitMembershipConsent(tenantId,offer);setMessage("ส่งคำขอแล้ว รอ Superadmin ตรวจสอบ ยังไม่มีการคิดเงินหรือย้ายสิทธิ์");}
  catch{setMessage("ไม่สามารถยืนยันผลจากระบบได้ กรุณาตรวจสอบสถานะล่าสุดก่อนทำรายการอีกครั้ง");}
  finally{setBusy(false);setChecked(false);refresh();}
 }
 if(!enabled)return null;
 return <section className="report-membership-terms" data-m7-owner-consent={tenantId}>
  <h4>ยอมรับเงื่อนไขสมาชิกใหม่</h4>
  {state.phase==="loading"||state.phase==="idle"?<p role="status">กำลังตรวจสถานะสมาชิก…</p>:state.phase==="error"?<p role="alert">ยังอ่านข้อมูลการสมัครสมาชิกไม่ได้</p>:latest?.status==="pending"?<>
   <p role="status">ส่งคำขอแล้ว รอการอนุมัติของ Superadmin</p><OfferDetails offer={latest}/><ProposedSchedule schedule={data.proposedSchedule}/>
   <p className="report-membership-terms-note">ยังไม่เริ่มรอบบิลใหม่ จนกว่าระบบ Invoice และการจำกัดสิทธิ์พร้อม</p>
  </>:!isOwner?<p>เจ้าของร้านเป็นผู้ส่งคำขอปรับเงื่อนไขสมาชิก</p>:<>
   {latest?.status==="rejected"?<p role="status">คำขอก่อนหน้าถูกปฏิเสธ กรุณาตรวจเงื่อนไขก่อนส่งใหม่{latest.reviewNote?" · "+latest.reviewNote:""}</p>:null}
   <label className="report-period-field"><span>เลือกแพ็กเกจ</span><select className="input" value={plan} onChange={e=>{setPlan(e.target.value);setChecked(false);}} disabled={busy}><option value="monthly">รายเดือน</option><option value="yearly">รายปี</option></select></label>
   {offer?<><OfferDetails offer={offer}/><p>เริ่มทดลองใช้ฟรีเดือนแรกเมื่อระบบอนุมัติเปิดใช้เงื่อนไขใหม่ ไม่เรียกเก็บย้อนหลัง หากราคา Master เปลี่ยน ต้องยอมรับเงื่อนไขใหม่อีกครั้ง</p></>:<p>ยังไม่มีราคา Master ที่ตรวจสอบได้</p>}
   <label><input type="checkbox" checked={checked} disabled={busy||!data?.writeEnabled||!offer} onChange={e=>setChecked(e.target.checked)}/> ข้าพเจ้าเป็นเจ้าของร้านและยอมรับราคาและเงื่อนไขการเริ่มสมาชิกใหม่ตามที่แสดง โดยไม่เรียกเก็บย้อนหลัง</label>
   <button type="button" className="btn btn-primary" disabled={disabled} onClick={submit}><i className="bi bi-send" aria-hidden="true"/> ส่งคำขอให้ Superadmin อนุมัติ</button>
   {data?.writeEnabled!==true?<p>ระบบยังไม่เปิดรับคำยอมรับเงื่อนไขสำหรับบัญชีนี้</p>:null}
  </>}
  {message?<p role="status">{message}</p>:null}
  <button type="button" className="btn btn-sm" disabled={busy} onClick={refresh}><i className="bi bi-arrow-clockwise" aria-hidden="true"/> ตรวจสถานะล่าสุด</button>
 </section>;
}
export function M7PlatformMembershipReview({tenantId}){
 const [open,setOpen]=useState(false);
 const {state,refresh}=useConsent(tenantId,true,open);
 const [note,setNote]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const pending=state.data?.latest?.status==="pending"?state.data.latest:null;
 async function reject(){
  if(!pending||busy||note.trim().length<20)return;
  setBusy(true);setMessage("");
  try{await rejectMembershipConsent(tenantId,pending.requestId,note.trim());setMessage("ปฏิเสธคำขอแล้ว");setNote("");}
  catch{setMessage("ไม่สามารถยืนยันผล กรุณาตรวจสอบสถานะล่าสุด");}
  finally{setBusy(false);refresh();}
 }
 return <details className="tenant-control-billing-panel" data-m7-platform-consent={tenantId} onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary><i className="bi bi-patch-check" aria-hidden="true"/> การสมัครสมาชิกและแพ็กเกจ M7</summary>
  {open?<div style={{display:"grid",gap:8,padding:"10px 0"}}>
   <p>ตรวจคำยอมรับของ Owner ก่อนอนุมัติ ไม่เรียกเก็บย้อนหลังและไม่เปลี่ยนสถานะร้านเดิมโดยอัตโนมัติ</p>
   {state.phase==="loading"||state.phase==="idle"?<p role="status">กำลังอ่านสถานะ…</p>:state.phase==="error"?<p role="alert">ยังอ่านข้อมูลคำขอไม่ได้</p>:pending?<>
    <p role="status">คำขอจาก Owner · รออนุมัติ</p><OfferDetails offer={pending}/><ProposedSchedule schedule={state.data.proposedSchedule}/>
    <label>หมายเหตุผู้ตรวจสอบ (อย่างน้อย 20 ตัวอักษร)<textarea className="form-control" value={note} onChange={e=>setNote(e.target.value)} maxLength={600} rows={3}/></label>
    <button type="button" className="btn btn-sm" disabled title="ระบบ Invoice, Service Credit และ Hold ยังไม่พร้อม">อนุมัติและเริ่มรอบบิลใหม่</button>
    <button type="button" className="btn btn-sm" disabled={busy||note.trim().length<20} onClick={reject}>ปฏิเสธ</button>
    <p role="status">ยังไม่อนุมัติเปิดใช้: ระบบ Invoice, Service Credit และ Hold ต้องพร้อมก่อน</p>
   </>:<p>{state.data?.latest?.status==="rejected"?"คำขอล่าสุดถูกปฏิเสธ":"ยังไม่มีคำขอจาก Owner"}</p>}
   <M7NativeAdoptionPreflight key={"preflight-"+tenantId} tenantId={tenantId}/>
   <M7PaymentHistoryAudit key={tenantId} tenantId={tenantId}/>
   {message?<p role="status">{message}</p>:null}<button type="button" className="btn btn-sm" disabled={busy} onClick={refresh}><i className="bi bi-arrow-clockwise" aria-hidden="true"/> รีเฟรช</button>
  </div>:null}
 </details>;
}
