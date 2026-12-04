// Source membership card layout; terms are now assigned in Firebase,
// not by a separate approval workflow.
import {billingCycleFromTenant,firstTenantRegistrationDate,formatBillingCycleRange} from "@/utils/billingCycleDisplay";
const money = value => Number.isFinite(Number(value))
  ? new Intl.NumberFormat("th-TH", {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(Number(value)) : "—";
const validAmount=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
export function membershipConfigured(tenant){
 const p=tenant?.subscriptionPricingSnapshot;
 return Boolean(tenant?.id&&["monthly","yearly"].includes(tenant.planCode)&&p?.currency==="THB"&&
 validAmount(p.monthly?.payable)&&p.monthly.payable>0&&validAmount(p.annual?.payable)&&p.annual.payable>0&&
 validAmount(p.deliveryThreshold)&&p.deliveryThreshold>0&&validAmount(p.deliveryShareRate)&&p.deliveryShareRate<=100&&
 billingCycleFromTenant(tenant));
}
function MerchantMembershipTerms({tenant,configured,cycle,access}) {
  const p=tenant.subscriptionPricingSnapshot||{};
  const current=access?.enabled===true&&[access.premiumMonthlyPrice,access.premiumAnnualPrice,access.deliveryThreshold,access.deliveryShareRate].every(validAmount);
  const monthlyPrice=current?money(access.premiumMonthlyPrice)+" บาท":configured?money(p.monthly.payable)+" บาท":"—";
  const annualPrice=current?money(access.premiumAnnualPrice)+" บาท":configured?money(p.annual.payable)+" บาท":"—";
  const threshold=current?money(access.deliveryThreshold)+" บาท":configured?money(p.deliveryThreshold)+" บาท":"—";
  const shareRate=current?money(access.deliveryShareRate)+"%":configured?money(p.deliveryShareRate)+"%":"—";
  const plan=tenant.planCode;
  const terms=[
    {icon:"bi-gift",title:"สิทธิ์ทดลองใช้ฟรี",detail:"ทดลองใช้ฟรีเดือนแรก เริ่มคิดค่าบริการเมื่อเข้ารอบสมาชิกที่บันทึกจริง โดยไม่คิดย้อนหลังสำหรับร้านทดสอบที่ย้ายเงื่อนไข"},
    {icon:"bi-calendar3",title:"ค่าบริการตามรอบสมาชิก",detail:"เรียกเก็บตามแพ็กเกจรายเดือนหรือรายปีที่กำหนดไว้ โดยใช้รอบสมาชิกจริง ส่วนแบ่ง Delivery คิดเฉพาะยอดขายที่เข้าเงื่อนไขและปิดบัญชีแล้ว"},
    {icon:"bi-bicycle",title:"การคำนวณยอด Delivery",detail:"ใช้ยอดขายสินค้า ไม่รวมค่าจัดส่ง และคำนวณตามเพดานกับอัตราส่วนแบ่งที่กำหนดสำหรับร้าน"},
    {icon:"bi-receipt-cutoff",title:"ออก Invoice และจำกัดสิทธิ์",detail:"สรุปยอดเวลา 00:00 น. และพิจารณาจำกัดสิทธิ์จาก Invoice ค้างชำระเมื่อถึง 00:20 น. ตามเวลาไทย"},
    {icon:"bi-shield-check",title:"ชำระเงินและคืนสิทธิ์",detail:"ชำระยอดสุทธิตาม Invoice ผ่าน QR Payment หรือ Stripe ระบบจะคืนสิทธิ์เมื่อยืนยันการชำระสำเร็จและไม่มี Hold อื่นค้างอยู่"},
  ];
  return <div className="report-membership-terms" data-merchant-membership-terms data-merchant-terms-source={configured?"firebase":"missing"}>
    <div className="report-membership-content-heading"><div>
      <h4>รายละเอียดแพ็กเกจและสิทธิ์ของร้าน</h4>
      <p>{current?"อัตราค่าบริการส่วนกลางและเงื่อนไขรอบบิลปัจจุบัน":"ข้อมูลแพ็กเกจที่บันทึกไว้ในระบบ"}</p>
    </div>{configured?<span className="report-membership-confirmed"><i className="bi bi-check-circle-fill" aria-hidden="true"/> กำหนดแพ็กเกจแล้ว</span>:null}</div>
    <div className="report-membership-terms-grid">
      <div><span>แพ็กเกจที่เลือก</span><strong>{plan=== "yearly"?"รายปี":plan==="monthly"?"รายเดือน":"ยังไม่ระบุแพ็กเกจ"}</strong></div>
      <div><span>ค่าบริการตามแพ็กเกจ</span><strong>{plan==="yearly"?annualPrice:monthlyPrice}</strong></div>
      <div><span>เพดานยอด Delivery</span><strong>{threshold}</strong></div>
      <div><span>อัตราส่วนแบ่ง Delivery</span><strong>{shareRate}</strong></div>
      <div><span>ช่องทางชำระเงิน</span><strong>QR Payment / Stripe</strong></div>
    </div>
    {configured?<div className="report-membership-cycle" aria-label="วันที่สมัครและรอบ Delivery">
      <span><i className="bi bi-calendar-check" aria-hidden="true"/> วันที่สมัครครั้งแรก <strong>{firstTenantRegistrationDate(tenant)||"—"}</strong></span>
      <span><i className="bi bi-arrow-repeat" aria-hidden="true"/> รอบ Delivery <strong>{cycle?formatBillingCycleRange(cycle.startDate,cycle.endDate):"—"}</strong></span>
    </div>:<p className="report-membership-terms-note">ข้อมูลแพ็กเกจในระบบยังไม่ครบถ้วน</p>}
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

export function RevenueShareMembershipCard({tenant,access}){
 if(!tenant?.id)return null;
 const configured=membershipConfigured(tenant);
 return <details className="report-membership-settings" data-member-package={tenant.id} aria-label="สมาชิกและแพ็กเกจ">
  <summary><i className="bi bi-gear report-membership-original-icon" aria-hidden="true"/><span className="report-membership-summary-text"><strong>การสมัครสมาชิกและแพ็กเกจ{configured?<i className="bi bi-patch-check-fill report-membership-verified-icon" aria-label="กำหนดแพ็กเกจแล้ว" role="img"/>:null}</strong><small>รายละเอียดแพ็กเกจและเงื่อนไขสมาชิก</small></span><i className="bi bi-chevron-down" aria-hidden="true"/></summary>
  <div className="report-membership-settings-body">
   <h3>เงื่อนไขสมาชิกสำหรับร้านค้า</h3>
   <MerchantMembershipTerms tenant={tenant} configured={configured} cycle={billingCycleFromTenant(tenant)} access={access}/>
  </div>
 </details>;
}
