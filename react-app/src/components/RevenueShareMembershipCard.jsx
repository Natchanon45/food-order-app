import {M7OwnerMembershipConsent} from "@/components/M7MembershipConsentPanels";
import {useEffect,useState} from "react";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";

// LUKKAJA M7PolicyAcceptancePanels: merchant membership presentation.
// Consent is captured separately; financial activation is not certified.
export function RevenueShareMembershipCard({tenant,isOwner,access,billingCycleRange,firstRegisteredDate,intlLocale,money}) {
  const rc=(th,en)=>intlLocale.startsWith("th")?th:en;
  const [open,setOpen]=useState(false);
  const [quota,setQuota]=useState(null);
  useEffect(()=>{
    if(!open)return;
    let active=true;
    httpsCallable(functions,"getPublicSubscriptionPricing")({}).then(({data})=>{
      const value=data?.config?.monthlySlipQuota;
      if(active)setQuota(data?.ok===true&&Number.isSafeInteger(value)&&value>=0?value:null);
    }).catch(()=>{if(active)setQuota(null);});
    return()=>{active=false;};
  },[open]);
  const valid=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0;
  const amount=value=>valid(value)?money(value)+" "+rc("บาท","THB"):"—";
  const plan=tenant.planCode==="monthly"?rc("รายเดือน","Monthly"):["yearly","annual"].includes(tenant.planCode)?rc("รายปี","Yearly"):rc("รอยืนยันแพ็กเกจ","Package unconfirmed");
  const terms=[
    {icon:"bi-gift",title:rc("สิทธิ์ทดลองใช้ฟรี","Free trial"),detail:rc("ทดลองใช้ฟรีเดือนแรกตามวันเริ่มใช้งานที่บันทึกไว้ ตรวจสอบรอบสมาชิกจริงก่อนเรียกเก็บค่าบริการ","First month trial follows the recorded activation date. Check the actual membership period before billing.")},
    {icon:"bi-calendar3",title:rc("ค่าบริการตามรอบสมาชิก","Membership billing cycle"),detail:rc("ค่าบริการตามแพ็กเกจรายเดือนหรือรายปี ส่วนแบ่ง Delivery คำนวณเฉพาะยอดขายที่เข้าเงื่อนไข","Monthly or annual package fees; Delivery share is calculated on eligible sales only.")},
    {icon:"bi-bicycle",title:rc("การคำนวณยอด Delivery","Delivery sales calculation"),detail:rc("ใช้ยอดขายสินค้า ไม่รวมค่าจัดส่ง และคิดส่วนแบ่งเฉพาะยอดที่เกินเพดานตามอัตราที่กำหนด","Merchandise sales exclude delivery fees; only sales above the threshold are chargeable.")},
    {icon:"bi-receipt-cutoff",title:rc("ออก Invoice และจำกัดสิทธิ์","Invoices and access"),detail:rc("ตรวจสอบรายการเรียกเก็บจากทะเบียน Invoice และสถานะการใช้งานของร้าน ไม่ถือว่ายอดคำนวณในรายงานเป็น Invoice","Check issued invoices and shop access; calculated sales share alone is not an issued invoice.")},
    {icon:"bi-shield-check",title:rc("ชำระเงินและคืนสิทธิ์","Payment and restored access"),detail:rc("ชำระผ่านช่องทางที่ระบบเปิดให้ใช้งานและตรวจสอบหลักฐานก่อนยืนยัน ไม่ถือว่าการแนบหลักฐานเป็นการชำระสำเร็จโดยอัตโนมัติ","Use available payment methods. Submitting evidence alone does not confirm settlement.")},
  ];
  return <details className="report-membership-settings" aria-label={rc("ตั้งค่าสมาชิกและแพ็กเกจ","Membership and package settings")} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><i className="bi bi-gear report-membership-original-icon" aria-hidden="true"/><span className="report-membership-summary-text"><strong>{rc("การสมัครสมาชิกและแพ็กเกจ","Membership and packages")}</strong><small>{rc("เปิดเมื่อจำเป็นต้องสมัครหรือปรับเงื่อนไขสมาชิก","Open to review membership terms")}</small></span><i className="bi bi-chevron-down" aria-hidden="true"/></summary>
    <div className="report-membership-settings-body">
      <h3>{rc("เงื่อนไขสมาชิกสำหรับร้านค้า","Merchant membership terms")}</h3>
      <div className="report-membership-terms" data-merchant-membership-terms data-merchant-terms-source="firebase-current-settings">
        <div className="report-membership-content-heading"><div>
          <h4>{rc("รายละเอียดแพ็กเกจและสิทธิ์ของร้าน","Package and shop entitlements")}</h4>
          <p>{rc("แพ็กเกจปัจจุบันและอัตราค่าบริการตามการตั้งค่า Firebase","Current package and Firebase configured rates")}</p>
        </div></div>
        <div className="report-membership-terms-grid">
          <div><span>{rc("แพ็กเกจที่เลือก","Selected package")}</span><strong>{plan}</strong></div>
          <div><span>{rc("ค่าบริการรายเดือน","Monthly service fee")}</span><strong>{amount(access?.premiumMonthlyPrice)}</strong><small>{rc("ราคาส่วนกลาง","Central pricing")}</small></div>
          <div><span>{rc("เพดานยอด Delivery","Delivery threshold")}</span><strong>{amount(access?.deliveryThreshold)}</strong></div>
          <div><span>{rc("อัตราส่วนแบ่ง Delivery","Delivery share rate")}</span><strong>{valid(access?.deliveryShareRate)?money(access.deliveryShareRate)+"%":"—"}</strong></div>
          <div><span>{rc("โควตาตรวจสลิป","Slip quota")}</span><strong>{quota===null?"—":quota+" "+rc("ครั้ง/รอบ","per cycle")}</strong><small>{rc("โควตาตามราคาส่วนกลาง · ไม่ใช่ยอดคงเหลือของร้าน","Central quota, not the shop remaining entitlement")}</small></div>
        </div>
        <div className="report-membership-cycle" aria-label={rc("วันเริ่มสิทธิ์และรอบ Delivery","Activation and Delivery cycle")}>
          <span><i className="bi bi-calendar-check" aria-hidden="true"/> {rc("สมัคร/เปิดใช้งานครั้งแรก","First registration")} <strong>{firstRegisteredDate||"—"}</strong></span>
          <span><i className="bi bi-arrow-repeat" aria-hidden="true"/> {rc("รอบ Delivery","Delivery cycle")} <strong>{billingCycleRange||"—"}</strong></span>
        </div>
        <section className="report-membership-rules" aria-label={rc("หลักเกณฑ์การใช้งานและการชำระเงิน","Service and payment rules")}>
          <h4>{rc("หลักเกณฑ์การใช้งานและการชำระเงิน","Service and payment rules")}</h4>
          <ol className="report-membership-rule-list">{terms.map(({icon,title,detail})=><li key={icon}><span className="report-membership-rule-icon"><i className={"bi "+icon} aria-hidden="true"/></span><div><strong>{title}</strong><p>{detail}</p></div></li>)}</ol>
        </section>
        <p className="report-membership-terms-note">{rc("ข้อมูลด้านบนคือการตั้งค่าปัจจุบัน ยังไม่ใช่แพ็กเกจ M7 ที่อนุมัติแล้ว","Current settings, not an approved M7 membership.")}</p>
      </div>
      <M7OwnerMembershipConsent tenantId={tenant.id} isOwner={isOwner} enabled={open} initialPlan={tenant.planCode}/>
    </div>
  </details>;
}
