// Merchant review JSX ported from LUKKAJA 6d4ac1f. Firebase consent adapter only.
import {useEffect,useState,useCallback} from "react";
import {readPlatformMembershipConsent,rejectMembershipConsent} from "@/data/m7MembershipConsent";
const errorLabel="ไม่สามารถยืนยันผลจากระบบได้ กรุณาตรวจสอบสถานะล่าสุดก่อนทำรายการอีกครั้ง";
const money=value=>Number.isFinite(Number(value))?new Intl.NumberFormat("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value)):"—";
function useAcceptance(tenantId,enabled){
 const [state,setState]=useState({tenantId:"",status:"idle",data:null});
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  if(!enabled||!tenantId)return;
  let current=true;setState({tenantId,status:"loading",data:null});
  readPlatformMembershipConsent(tenantId).then(data=>{if(current)setState({tenantId,status:"ready",data});})
   .catch(()=>{if(current)setState({tenantId,status:"error",data:null});});
  return()=>{current=false;};
 },[tenantId,enabled,revision]);
 return {state:state.tenantId===tenantId?state:{status:"idle",data:null},refresh:useCallback(()=>setRevision(v=>v+1),[])};
}
function OfferDetails({offer}) {
  const p = offer.price || {};
  return <p>แพ็กเกจ {offer.planCode === "yearly" ? "รายปี" : "รายเดือน"} · ค่าบริการ {money(p.monthlyPrice)} บาท/เดือน ·
    เพดาน Delivery {money(p.deliveryThreshold)} บาท · ส่วนแบ่ง {money(p.deliveryShareRate)}% ·
    ช่องทางชำระเงิน QR Payment / Stripe</p>;
}

export function M7PlatformMembershipReview({tenantId, enabled}) {
  const {state,refresh}=useAcceptance(tenantId,enabled);
  const [note,setNote]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  if (!enabled || !tenantId || state.status==="idle" || state.status==="loading" ||
      (state.status==="ready" && state.data?.alreadyAdopted===true)) return null;
  const data=state.data;
  const pending=data?.latest?.status==="pending" ? data.latest : null;
  const review=async(action)=>{
    if (!pending || busy || !data.writeEnabled ||
        (action==="approve" && !data.activationReady) ||
        note.trim().length<20 || (action==="approve"&&!confirmed)) return;
    setBusy(true);setMessage("");
    try {if(action!=="reject")throw Error("M7_ACTIVATION_NOT_READY");
      await rejectMembershipConsent(tenantId,pending.requestId,note.trim());
      setMessage(action==="approve" ? "อนุมัติแล้ว โปรดตรวจวันเริ่มรอบบิลใหม่ในทะเบียน" : "ปฏิเสธคำขอแล้ว");
      setNote("");setConfirmed(false);refresh();}
    catch{setMessage(errorLabel);refresh();}
    finally{setBusy(false);}
  };
  return <section data-m7-superadmin-policy-review={tenantId} className="tenant-control-billing-panel">
    <h5>ย้ายร้านทดสอบเข้าเงื่อนไขสมาชิก M7</h5>
    <p>ต้องมีคำยอมรับของ Owner จริงและการตรวจสอบอิสระจาก Superadmin เท่านั้น ไม่มีการย้ายย้อนหลัง</p>
    {state.status==="loading"||state.status==="idle"?<p>กำลังอ่านสถานะ…</p>:
      state.status!=="ready"?<p role="alert">ยังอ่านข้อมูลการยอมรับไม่ได้ หรือยังไม่ติดตั้งตาราง</p>:
      data.alreadyAdopted?<p>ร้านนี้มีหลักฐานการย้าย M7 แล้ว</p>:
      pending?<>
        <p>คำขอจาก Owner · สถานะรออนุมัติ</p><OfferDetails offer={{planCode:pending.planCode,price:pending.price}}/>
        <label htmlFor={`m7-review-note-${tenantId}`}>หมายเหตุผู้ตรวจสอบ (อย่างน้อย 20 ตัวอักษร)</label>
        <textarea id={`m7-review-note-${tenantId}`} className="form-control" value={note} onChange={e=>setNote(e.target.value)} maxLength={600} rows={3}/>
        <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
          ยืนยันว่าเป็นข้อตกลงใหม่ ไม่ใช่การรับรองราคา/ยอดเงินย้อนหลัง</label>
        <button type="button" className="btn btn-sm" disabled={true} onClick={()=>review("approve")}>อนุมัติและเริ่มรอบบิลใหม่</button>
        <button type="button" className="btn btn-sm" disabled={busy || !data.writeEnabled || note.trim().length<20} onClick={()=>review("reject")}>ปฏิเสธ</button>
        {!data.activationReady?<p>ยังไม่อนุมัติเปิดใช้: ระบบ Invoice และ Hold ต้องพร้อมก่อน</p>:null}
      </>:<p>ยังไม่มีคำขอจาก Owner ของร้านนี้</p>}
    {message?<p role="status">{message}</p>:null}
    <button type="button" className="btn btn-sm" disabled={busy} onClick={refresh}>รีเฟรชสถานะ</button>
  </section>;
}
