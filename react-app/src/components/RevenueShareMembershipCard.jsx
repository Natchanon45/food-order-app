import { useCallback, useEffect, useState } from "react";
// LUKKAJA 6d4ac1f merchant JSX. Firebase transport adapter only.
import {readOwnMembershipConsent,submitMembershipConsent} from "@/data/m7MembershipConsent";
const readM7PolicyAcceptance=(tenantId,_platform,_signal)=>readOwnMembershipConsent(tenantId);
const acceptM7PolicyOffer=(tenantId,offer,accepted)=>{
  if(accepted!==true)throw Error("M7_ACCEPTANCE_CONSENT_REQUIRED");
  return submitMembershipConsent(tenantId,offer);
};

const errorLabel = "ไม่สามารถยืนยันผลจากระบบได้ กรุณาตรวจสอบสถานะล่าสุดก่อนทำรายการอีกครั้ง";
const money = value => Number.isFinite(Number(value))
  ? new Intl.NumberFormat("th-TH", {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(Number(value)) : "—";
// M7 canonical dates are Bangkok business-day strings (YYYY-MM-DD).
// Display dd/mm/yyyy without timezone conversion or Buddhist-year drift.
const m7DisplayDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  ? `${value.slice(8,10)}/${value.slice(5,7)}/${value.slice(0,4)}` : "—";
function OfferDetails({offer}) {
  const p = offer.price || {};
  return <p>แพ็กเกจ {offer.planCode === "yearly" ? "รายปี" : "รายเดือน"} · ค่าบริการ {money(p.monthlyPrice)} บาท/เดือน ·
    เพดาน Delivery {money(p.deliveryThreshold)} บาท · ส่วนแบ่ง {money(p.deliveryShareRate)}% ·
    ช่องทางชำระเงิน QR Payment / Stripe</p>;
}

// Merchant-facing summary of the existing billing rules. Prices, quota and
// share rates must come from a signed offer; never fabricate a shop-specific
// price or promise that a notice alone settles an issued invoice.
function MerchantMembershipTerms({offer,policy}) {
  // The active, signed M7 enrollment takes precedence over an unapproved
  // signup offer. Never display a public/default price as a merchant price.
  const p=offer?.price || {};
  const certified=policy?.sourceCertified===true;
  const monthlyPrice=certified?`${money(policy.originalMonthlyPriceCents/100)} บาท`:
    Number.isFinite(p.monthlyPrice)?`${money(p.monthlyPrice)} บาท`:"รอข้อมูลที่ยืนยันแล้ว";
  const threshold=certified?`${money(policy.deliveryThresholdCents/100)} บาท`:
    Number.isFinite(p.deliveryThreshold)?`${money(p.deliveryThreshold)} บาท`:"รอข้อมูลที่ยืนยันแล้ว";
  const shareRate=certified?`${money(policy.originalShareBasisPoints/100)}%`:
    Number.isFinite(p.deliveryShareRate)?`${money(p.deliveryShareRate)}%`:"รอข้อมูลที่ยืนยันแล้ว";
  const plan=certified?policy.originalPlan:offer?.planCode;
  const terms=[
    {icon:"bi-gift",title:"สิทธิ์ทดลองใช้ฟรี",detail:"ทดลองใช้ฟรีเดือนแรก เริ่มคิดค่าบริการเมื่อเข้ารอบสมาชิกที่บันทึกจริง โดยไม่คิดย้อนหลังสำหรับร้านทดสอบที่ย้ายเงื่อนไข"},
    {icon:"bi-calendar3",title:"ค่าบริการตามรอบสมาชิก",detail:"เรียกเก็บตามแพ็กเกจรายเดือนหรือรายปีที่อนุมัติแล้ว โดยใช้รอบสมาชิกจริง ส่วนแบ่ง Delivery คิดเฉพาะยอดขายที่เข้าเงื่อนไขและปิดบัญชีแล้ว"},
    {icon:"bi-bicycle",title:"การคำนวณยอด Delivery",detail:"ใช้ยอดขายสินค้า ไม่รวมค่าจัดส่ง และคำนวณตามเพดานกับอัตราส่วนแบ่งที่ร้านได้รับอนุมัติ"},
    {icon:"bi-receipt-cutoff",title:"ออก Invoice และจำกัดสิทธิ์",detail:"สรุปยอดเวลา 00:00 น. และพิจารณาจำกัดสิทธิ์จาก Invoice ค้างชำระเมื่อถึง 00:20 น. ตามเวลาไทย"},
    {icon:"bi-shield-check",title:"ชำระเงินและคืนสิทธิ์",detail:"ชำระยอดสุทธิตาม Invoice ผ่าน QR Payment หรือ Stripe ระบบจะคืนสิทธิ์เมื่อยืนยันการชำระสำเร็จและไม่มี Hold อื่นค้างอยู่"},
  ];
  return <div className="report-membership-terms" data-merchant-membership-terms data-merchant-terms-source={certified?"certified":offer?"pending-offer":"pending"}>
    <div className="report-membership-content-heading"><div>
      <h4>รายละเอียดแพ็กเกจและสิทธิ์ของร้าน</h4>
      <p>อัตราค่าบริการและเงื่อนไขที่ใช้กับร้านนี้</p>
    </div>{certified?<span className="report-membership-confirmed"><i className="bi bi-check-circle-fill" aria-hidden="true"/> ยืนยันแล้ว</span>:null}</div>
    <div className="report-membership-terms-grid">
      <div><span>แพ็กเกจที่เลือก</span><strong>{plan=== "yearly"?"รายปี":plan==="monthly"?"รายเดือน":"รอยืนยันแพ็กเกจ"}</strong></div>
      <div><span>ค่าบริการรายเดือน</span><strong>{monthlyPrice}</strong></div>
      <div><span>เพดานยอด Delivery</span><strong>{threshold}</strong></div>
      <div><span>อัตราส่วนแบ่ง Delivery</span><strong>{shareRate}</strong></div>
      <div><span>ช่องทางชำระเงิน</span><strong>QR Payment / Stripe</strong></div>
    </div>
    {certified?<div className="report-membership-cycle" aria-label="วันเริ่มสิทธิ์และรอบ Delivery">
      <span><i className="bi bi-calendar-check" aria-hidden="true"/> เริ่มใช้สิทธิ์ <strong>{m7DisplayDate(policy.firstActivatedOn)}</strong></span>
      <span><i className="bi bi-arrow-repeat" aria-hidden="true"/> รอบ Delivery <strong>{m7DisplayDate(policy.deliveryCycleStartDay)} – {m7DisplayDate(policy.deliveryCycleEndDay)}</strong></span>
    </div>:<p className="report-membership-terms-note">ยังไม่มีหลักฐานแพ็กเกจที่อนุมัติ โปรดตรวจสอบข้อมูลสมาชิกก่อนดำเนินการ</p>}
    <section className="report-membership-rules" aria-label="หลักเกณฑ์การใช้งานและการชำระเงิน">
      <h4>หลักเกณฑ์การใช้งานและการชำระเงิน</h4>
      <ol className="report-membership-rule-list">
        {terms.map(({icon,title,detail},index)=><li key={title}>
          <span className="report-membership-rule-icon"><i className={`bi ${icon}`} aria-hidden="true"/></span>
          <div><strong>{title}</strong><p>{detail}</p></div>
        </li>)}
      </ol>
    </section>
  </div>;
}

function useAcceptance(tenantId, platform, enabled) {
  const [state, setState] = useState({tenantId:"", status:"idle", data:null});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled || !tenantId) return;
    const controller = new AbortController();
    setState({tenantId, status:"loading", data:null});
    readM7PolicyAcceptance(tenantId, platform, controller.signal)
      .then(data => {if (!controller.signal.aborted) setState({tenantId,status:"ready",data});})
      .catch(() => {if (!controller.signal.aborted) setState({tenantId,status:"unavailable",data:null});});
    return () => controller.abort();
  },[tenantId,platform,enabled,revision]);
  return {state:state.tenantId === tenantId ? state : {status:"idle",data:null},
    refresh:useCallback(() => setRevision(value=>value+1),[])};
}

export function M7OwnerPolicyAcceptance({tenantId, isOwner, policyState}) {
  const {state, refresh} = useAcceptance(tenantId,false,isOwner);
  const [plan, setPlan] = useState("monthly");
  const [checked, setChecked] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  // Keep the original card from the screenshot available to Owner and Admin,
  // including when already adopted; only the Owner may submit a new offer.
  if (!tenantId) return null;
  const policy=policyState?.tenantId===tenantId&&policyState?.kind==="ready"&&
    policyState.data?.sourceCertified===true?policyState.data:null;
  const data=state.data;
  const offer=data?.offers?.find(item=>item.planCode===plan);
  const submitting=busy || data?.writeEnabled !== true || data?.alreadyAdopted===true ||
    data?.latest?.status==="pending" || !offer || !checked;
  const submit=async()=>{
    if (submitting) return;
    setBusy(true);setMessage("");
    try {await acceptM7PolicyOffer(tenantId,offer,checked);setChecked(false);refresh();setMessage("ส่งคำขอแล้ว รอ Superadmin ตรวจสอบ ยังไม่มีการคิดเงินหรือย้ายสิทธิ์");}
    catch {setMessage(errorLabel);refresh();}
    finally {setBusy(false);}
  };
  return <details className="report-membership-settings" data-m7-owner-policy-acceptance={tenantId} aria-label="ตั้งค่าสมาชิกและแพ็กเกจ">
    <summary><i className="bi bi-gear report-membership-original-icon" aria-hidden="true"></i><span className="report-membership-summary-text"><strong>การสมัครสมาชิกและแพ็กเกจ{policy?<i className="bi bi-patch-check-fill report-membership-verified-icon" aria-label="ยืนยันแพ็กเกจแล้ว" role="img"></i>:null}</strong><small>เปิดเมื่อจำเป็นต้องสมัครหรือปรับเงื่อนไขสมาชิก</small></span><i className="bi bi-chevron-down" aria-hidden="true"></i></summary>
    <div className="report-membership-settings-body">
    <h3>เงื่อนไขสมาชิกสำหรับร้านค้า</h3>
    <MerchantMembershipTerms offer={data?.latest?.status==="pending"?data.latest:offer} policy={policy} />
    {policy||data?.alreadyAdopted===true?null:
      !isOwner?<p>เจ้าของร้านเป็นผู้ส่งคำขอปรับเงื่อนไขสมาชิก</p>:
      state.status==="loading" || state.status==="idle" ? <p>กำลังตรวจสถานะสมาชิก…</p> :
      state.status!=="ready" ? <p role="alert">ยังอ่านข้อมูลการสมัครสมาชิกไม่ได้</p> :
      data.latest?.status==="pending" ? <p>ส่งคำขอแล้ว รอการอนุมัติของ Superadmin</p> : <>
        <label htmlFor="m7-owner-plan">เลือกแพ็กเกจ</label>
        <select id="m7-owner-plan" value={plan} onChange={e=>{setPlan(e.target.value);setChecked(false);}} disabled={busy}>
          <option value="monthly">รายเดือน</option><option value="yearly">รายปี</option>
        </select>
        {offer ? <OfferDetails offer={offer}/> : null}
        <label><input type="checkbox" checked={checked} disabled={busy || !data.writeEnabled}
          onChange={e=>setChecked(e.target.checked)}/> ข้าพเจ้าเป็นเจ้าของร้านและยอมรับราคาและเงื่อนไขการเริ่มสมาชิกใหม่ตามที่แสดง</label>
        <button type="button" className="btn btn-primary" disabled={submitting} onClick={submit}>ส่งคำขอให้ Superadmin อนุมัติ</button>
        {!data.writeEnabled ? <p>ระบบยังไม่เปิดรับคำยอมรับเงื่อนไข</p> : null}
      </>}
    {message ? <p role="status">{message}</p> : null}
    {isOwner&&!policy?<button className="btn btn-sm" type="button" onClick={refresh} disabled={busy}>ตรวจสถานะล่าสุด</button>:null}
    </div>
  </details>;
}

// Preserve the existing report call site. Certification must come from a
// scoped, verified policy response; consent-only responses never qualify.
// The live policy reader/approval is a separate review point.
export function RevenueShareMembershipCard({tenant,isOwner,policyState}){
  return <M7OwnerPolicyAcceptance tenantId={tenant?.id} isOwner={isOwner} policyState={policyState}/>;
}
