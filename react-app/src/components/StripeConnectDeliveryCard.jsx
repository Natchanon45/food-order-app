import {useCallback,useEffect,useState} from "react";
import {stripeConnectDeliveryApi as api} from "@/data/stripeConnectDeliveryApi";
import {sweetConfirm} from "./sweetDialog";
import "@/ui/stripe-connect-delivery-source.css";

// Backend state is authoritative. "not_connected" is NOT a Stripe review.
const empty={status:"loading",data:null};
const statusLabels={
 not_connected:"ยังไม่ได้เชื่อมต่อ Stripe Connect",
 pending_verification:"อยู่ระหว่างตรวจสอบบัญชี Stripe Connect",
 rejected:"บัญชี Stripe Connect ไม่ผ่านการตรวจสอบ",
 ready_for_sandbox:"พร้อมทดสอบ Stripe Connect",
};
const statusDescriptions={
 not_connected:"ยังไม่มี Connected Account ของร้านในระบบนี้ และยังไม่ใช่คำขอที่ Stripe กำลังพิจารณา การยืนยันสิทธิ์ร้านอาหารของแพลตฟอร์มต้องดำเนินการกับ Stripe ก่อน",
 pending_verification:"มีบัญชีร้านเชื่อมต่อแล้ว แต่ยังรอผลการตรวจสอบบัญชีและสิทธิ์จาก Stripe จึงยังไม่เปิดรับชำระ Delivery",
 rejected:"บัญชีนี้ยังไม่สามารถรับชำระ Delivery ผ่าน Stripe Connect ได้ โปรดตรวจสอบผลการพิจารณากับ Stripe",
 ready_for_sandbox:"สถานะบัญชีผ่านเงื่อนไขการทดสอบแล้ว แต่ยังไม่ใช่การอนุมัติรับเงินจริง (Live Mode)",
};
export function StripeConnectDeliveryCard({isOwner=false,onReadinessChange}){
 const [result,setResult]=useState(empty);
 const [version,setVersion]=useState(0);
 const [entityType,setEntityType]=useState("");
 const [acknowledge,setAcknowledge]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState(()=>{
  if(typeof window==="undefined")return "";
  const params=new URLSearchParams(window.location.search);
  return params.has("stripe_connect_refresh")?"ลิงก์ Stripe เดิมหมดอายุ กรุณากดดำเนินการ Onboarding บัญชีเดิมเพื่อขอลิงก์ใหม่":
   params.has("stripe_connect_return")?"กลับจากหน้า Stripe แล้ว แต่ยังไม่ถือว่าบัญชีผ่านการตรวจสอบ กรุณากดตรวจสอบบัญชีจาก Stripe":"";
 });
 const refresh=useCallback(()=>setVersion(x=>x+1),[]);
 useEffect(()=>{
  let alive=true;
  setResult({status:"loading",data:null});
  api.get("api/tenant/stripe-connect/delivery/status").then(({data})=>{
   if(!alive)return;
   if(data?.source!=="tenant_stripe_connect_accounts"||data?.flow!=="direct_charges"||
      data?.merchantOwnsFunds!==true||data?.platformCollectsDeliveryProceeds!==false||
      data?.environment!=="sandbox"||data?.livePaymentsEnabled!==false||
      typeof data?.paymentEnabled!=="boolean"||
      !Object.hasOwn(statusLabels,data?.accountStatus)||
      (data?.paymentEnabled===true&&data?.accountStatus!=="ready_for_sandbox"))
      throw Error("STRIPE_CONNECT_STATUS_INVALID");
   setResult({status:"ready",data});
  }).catch(error=>{
   if(!alive)return;
   console.error("STRIPE_CONNECT_DELIVERY_STATUS_FAILED",error);
   setResult({status:"error",data:null});
  });
  return()=>{alive=false;};
 },[version]);
 const data=result.data;
 useEffect(()=>{onReadinessChange?.(result.status==="ready"&&data?.paymentEnabled===true&&data?.sc4ConnectedWebhookReady===true);},[result.status,data,onReadinessChange]);
 const promptpayDescriptions={
  not_requested:"ยังไม่ได้ร้องขอ",
  pending:"รอการเปิดความสามารถ",
  active:"Active (Sandbox)",
  inactive:"ยังไม่พร้อม",
  unavailable:"ยังไม่ทราบผล",
 };
 const promptpay=Object.hasOwn(promptpayDescriptions,data?.promptpayStatus)?data.promptpayStatus:"unavailable";
 const connected=!!data?.connectedAccountMasked;
 const canOnboard=isOwner&&result.status==="ready"&&data?.onboardingEnabled===true;
 // Public UAT on Linux may read the imported TEST account without exposing
 // the account-creation/onboarding Stripe CLI controls.
 const canSync=isOwner&&result.status==="ready"&&connected&&
  (data?.onboardingEnabled===true||data?.statusSyncEnabled===true);
 const start=async()=>{
  if(!canOnboard||busy||!acknowledge||(!connected&&!entityType))return;
  const approved=await sweetConfirm(
   connected?"กลับไปกรอกข้อมูลบัญชี Stripe Sandbox เดิมต่อใช่หรือไม่?":
   "ยืนยันการสร้างบัญชี Stripe Connect ทดสอบใหม่สำหรับร้านนี้? ข้อมูลของร้านจะถูกส่งให้ Stripe Sandbox และการสร้างบัญชีจะไม่เปิดรับเงินจริง",{
    title:"เชื่อมต่อ Stripe Sandbox",confirmText:"ดำเนินการต่อ",cancelText:"กลับ",
    confirmIcon:"shield-check",type:"warning"
   });
  if(!approved)return;
  setBusy(true);setError("");setNotice("");
  try{
   const {data:created}=await api.post("api/tenant/stripe-connect/delivery/onboarding",{
    entityType:entityType||"individual",acknowledgeSandbox:true,
   });
   const hosted=new URL(created?.onboardingUrl||"");
   if(created?.environment!=="sandbox"||created?.livePaymentsEnabled!==false||
      hosted.protocol!=="https:"||hosted.hostname!=="connect.stripe.com"||
      !hosted.pathname.startsWith("/setup/"))throw Error("INVALID_STRIPE_ONBOARDING_LINK");
   window.location.assign(hosted.href);
  }catch(err){
   const code=String(err?.response?.data?.error||"");
   const descriptions={
    CONNECT_CREATION_REQUIRES_OPERATOR_RECONCILIATION:"พบคำขอสร้างบัญชีที่ยังไม่ทราบผล ห้ามสร้างบัญชีใหม่ซ้ำ กรุณาให้ผู้ดูแลตรวจสอบกับ Stripe",
    CONNECT_PROVIDER_CREATION_REQUIRES_REVIEW:"Stripe ยังไม่ยืนยันคำขอสร้างบัญชี กรุณาให้ผู้ดูแลตรวจสอบก่อนลองอีกครั้ง",
    CONNECT_PROVIDER_ACCOUNT_REQUIRES_REVIEW:"Stripe ตอบกลับข้อมูลบัญชีไม่ตรงเงื่อนไขที่กำหนด ต้องให้ผู้ดูแลตรวจสอบ",
    CONNECT_ONBOARDING_LINK_RETRY_AVAILABLE:"Stripe ยังไม่สร้างลิงก์ Onboarding สามารถกดลองเปิดบัญชีเดิมอีกครั้งได้",
    CONNECT_PLATFORM_SANDBOX_ACCOUNT_UNAVAILABLE:"บัญชี Stripe Sandbox ของแพลตฟอร์มยังไม่พร้อม",
   };
   setError(descriptions[code]||"ไม่สามารถเริ่มเชื่อมบัญชี Stripe Sandbox ได้ กรุณาตรวจสอบสถานะกับผู้ดูแล");
   refresh();
  }finally{setBusy(false);}
 };
 const requestPromptpay=async()=>{
  if(!canOnboard||!connected||busy||!acknowledge||promptpay!=="not_requested")return;
  const approved=await sweetConfirm(
   "ต้องการยื่นคำขอเปิดความสามารถ PromptPay ในบัญชี Stripe Sandbox ของร้านนี้ใช่หรือไม่? ระบบยังไม่เปิดรับชำระ Delivery หรือ Live Payments",{
    title:"ขอเปิด PromptPay (Sandbox)",confirmText:"ยืนยันคำขอ",cancelText:"กลับ",
    type:"warning",confirmIcon:"qr-code",
   });
  if(!approved)return;
  setBusy(true);setError("");setNotice("");
  try{
   const {data:requested}=await api.post("api/tenant/stripe-connect/delivery/promptpay/request",{
    acknowledgeSandbox:true,
   });
   if(requested?.environment!=="sandbox"||requested?.paymentEnabled!==false||
      requested?.livePaymentsEnabled!==false)throw Error("INVALID_PROMPTPAY_RESPONSE");
   setNotice("ส่งคำขอ PromptPay Sandbox แล้ว กรุณากดตรวจสอบบัญชีจาก Stripe เพื่อติดตามความพร้อม");
   refresh();
  }catch(err){
   const code=String(err?.response?.data?.error||"");
   setError(code==="CONNECT_PROMPTPAY_ALREADY_REQUESTED"?
    "Stripe ได้รับคำขอ PromptPay แล้ว กรุณากดตรวจสอบบัญชีจาก Stripe":
    "Stripe ยังไม่ยืนยันการเปิด PromptPay สำหรับบัญชีร้านนี้ กรุณาตรวจสอบข้อจำกัดบัญชีและลองตรวจสถานะใหม่");
   refresh();
  }finally{setBusy(false);}
 };
 const sync=async()=>{
  if(!canSync||busy)return;
  setBusy(true);setError("");setNotice("");
  try{
   const {data:verified}=await api.post("api/tenant/stripe-connect/delivery/sync",{});
   if(verified?.livePaymentsEnabled!==false||verified?.paymentEnabled!==false)
    throw Error("INVALID_STRIPE_VERIFY_RESULT");
   setNotice("อ่านข้อมูลบัญชีจาก Stripe Sandbox แล้ว การกลับจาก Stripe ยังไม่ถือว่าได้รับอนุมัติ Live Payments");
   refresh();
  }catch{
   setError("ยังไม่สามารถยืนยันข้อมูลบัญชีจาก Stripe Sandbox ได้ กรุณาตรวจสอบบัญชีและลองใหม่");
  }finally{setBusy(false);}
 };
 return <section className="stripe-connect-delivery" aria-label="เชื่อมต่อ Stripe เพื่อรับชำระเงิน Delivery">
  <header className="stripe-connect-delivery-head">
   <span className="stripe-connect-delivery-head-icon"><i className="bi bi-credit-card-2-front" aria-hidden="true"/></span>
   <div className="stripe-connect-delivery-head-copy"><strong>รับชำระ Delivery ผ่าน Stripe Connect</strong><small>รับเงินเข้าบัญชี Stripe ของร้านโดยตรง ไม่ผ่านบัญชี Platform</small></div>
   <span className="stripe-connect-delivery-badge">Sandbox</span>
  </header>
  <div className="stripe-connect-delivery-status" role="status">
   <div className="stripe-connect-delivery-status-line">
    <span className="stripe-connect-delivery-status-dot" aria-hidden="true"/>
    <div>
     <strong>{result.status==="loading"?"กำลังตรวจสอบสถานะ":result.status==="error"?"ยังอ่านสถานะไม่ได้":statusLabels[data.accountStatus]}</strong>
     <p>{result.status==="error"?"ระบบไม่สามารถตรวจสอบสถานะบัญชีร้านได้ จึงไม่อนุญาตให้รับชำระด้วย Stripe Connect":
       result.status==="loading"?"กำลังอ่านข้อมูลบัญชี Stripe Connect จากระบบ":
       statusDescriptions[data.accountStatus]}</p>
    </div>
   </div>
   {data?.connectedAccountMasked?<div className="stripe-connect-delivery-account">บัญชีที่เชื่อม: <strong>{data.connectedAccountMasked}</strong></div>:null}
   {connected&&<div className="stripe-connect-capability-status" data-stripe-connect-capabilities>
    <div><small>บัตร (Sandbox)</small><strong>{data.chargesEnabled?"Active":"ยังไม่พร้อม"}</strong></div>
    <div><small>PromptPay (Sandbox)</small><strong>{promptpayDescriptions[promptpay]}</strong></div>
    <div><small>Payout (Sandbox)</small><strong>{data.payoutsEnabled?"Active":"ยังไม่พร้อม"}</strong></div>
    <div><small>สิทธิ์ร้านอาหาร / Live</small><strong>ยังไม่อนุมัติ</strong></div>
    <p>แสดงข้อมูลจากการตรวจสอบครั้งล่าสุด {data.lastCheckedUTC?new Date(data.lastCheckedUTC).toLocaleString("th-TH",{timeZone:"Asia/Bangkok"}):"ยังไม่ได้ตรวจสอบ"} ความพร้อมของ Sandbox ไม่ใช่สิทธิ์เปิด Live Payments</p>
   </div>}
  </div>
  {canOnboard&&<div className="stripe-connect-onboarding" data-stripe-connect-sc2>
   <div className="stripe-connect-onboarding-head"><i className="bi bi-person-vcard" aria-hidden="true"/>
    <div><strong>เชื่อมบัญชีร้านผ่าน Stripe Sandbox</strong>
     <small>เจ้าของร้านเป็นผู้เริ่มขั้นตอน Stripe-hosted onboarding ด้วยตนเอง ข้อมูลบัญชีร้านไม่ผ่านระบบ PENGUIN</small></div>
   </div>
   {!connected&&<label className="stripe-connect-entity">
    ประเภทธุรกิจของเจ้าของบัญชี
    <select value={entityType} onChange={e=>setEntityType(e.target.value)} disabled={busy}>
     <option value="">เลือกประเภทธุรกิจ</option>
     <option value="individual">บุคคลธรรมดา</option>
     <option value="company">นิติบุคคล</option>
    </select>
   </label>}
   <label className="stripe-connect-consent">
    <input type="checkbox" checked={acknowledge} onChange={e=>setAcknowledge(e.target.checked)} disabled={busy}/>
    <span>รับทราบว่าเป็นบัญชี Stripe Sandbox สำหรับทดสอบเท่านั้น ไม่ใช่การอนุมัติธุรกิจอาหารหรือเปิดรับเงินจริง</span>
   </label>
   <div className="stripe-connect-onboarding-actions">
    <button type="button" className="stripe-connect-onboard-button"
      disabled={busy||!acknowledge||(!connected&&!entityType)}
      onClick={()=>void start()}><i className="bi bi-box-arrow-up-right" aria-hidden="true"/>
      {busy?"กำลังติดต่อ Stripe…":connected?"ดำเนินการ Onboarding บัญชีเดิม":"เริ่มเชื่อมต่อ Stripe Sandbox"}
    </button>
    {connected&&promptpay==="not_requested"&&<button type="button" className="stripe-connect-promptpay-button"
      disabled={busy||!acknowledge} onClick={()=>void requestPromptpay()}>
      <i className="bi bi-qr-code" aria-hidden="true"/> ขอเปิด PromptPay Sandbox</button>}
    {connected&&<button type="button" className="stripe-connect-sync-button" disabled={busy}
      onClick={()=>void sync()}><i className="bi bi-arrow-repeat" aria-hidden="true"/> ตรวจสอบบัญชีจาก Stripe</button>}
   </div>
   {error&&<p className="stripe-connect-onboarding-error" role="alert">{error}</p>}
   {notice&&<p className="stripe-connect-onboarding-note" role="status">{notice}</p>}
  </div>}
  {canSync&&!canOnboard&&<div className="stripe-connect-onboarding" data-stripe-connect-status-sync>
   <div className="stripe-connect-onboarding-head">
    <i className="bi bi-shield-check" aria-hidden="true"/>
    <div><strong>ตรวจสอบบัญชี Stripe Sandbox</strong><small>อ่านสถานะบัญชี Test ที่เชื่อมต่อไว้แล้ว ไม่สร้างบัญชีใหม่และไม่เปิดรับเงินจริง</small></div>
   </div>
   <div className="stripe-connect-onboarding-actions">
    <button type="button" className="stripe-connect-sync-button" disabled={busy}
     onClick={()=>void sync()}><i className="bi bi-arrow-repeat" aria-hidden="true"/> ตรวจสอบบัญชีจาก Stripe</button>
   </div>
   {error&&<p className="stripe-connect-onboarding-error" role="alert">{error}</p>}
   {notice&&<p className="stripe-connect-onboarding-note" role="status">{notice}</p>}
  </div>}
  {connected&&<div className="stripe-connect-sc34-readiness" data-stripe-connect-sc34>
   <strong><i className="bi bi-shield-check" aria-hidden="true"/> Delivery Checkout + Webhook (Sandbox)</strong>
   <div className="stripe-connect-sc34-checks">
    <span><i className={"bi "+(data.sc4ConnectedWebhookReady?"bi-check-circle-fill":"bi-lock")} aria-hidden="true"/>
     Connect Webhook: {data.sc4ConnectedWebhookReady?"เปิดตัวรับเหตุการณ์แล้ว":"ยังไม่เปิด Listener แยก"}</span>
    <span><i className={"bi "+(data.sc3SandboxCheckoutReady?"bi-check-circle-fill":"bi-lock")} aria-hidden="true"/>
     ทดลอง Checkout: {data.sc3SandboxCheckoutReady?"พร้อมเฉพาะบิลทดสอบที่จัดเตรียม":"ยังปิดจนกว่าจะยืนยัน Webhook"}</span>
    <span><i className="bi bi-lock" aria-hidden="true"/> Customer Delivery: {data.connectedCheckoutPublicEnabled?"พร้อมทดสอบ Sandbox":"ยังไม่เปิด"} / Live: ยังไม่เปิด</span>
   </div>
   <p>การที่ Card, PromptPay และ Payout เป็น Active ใน Sandbox ไม่ใช่การอนุมัติธุรกิจร้านอาหารสำหรับ Live และยังไม่ใช่การชำระเงินของออเดอร์</p>
  </div>}
  <div className="stripe-connect-delivery-steps">
   <div><i className="bi bi-shield-check" aria-hidden="true"/><span><strong>1. ยืนยันประเภทกิจการ</strong><small>ตรวจสอบคุณสมบัติร้านอาหารกับ Stripe Thailand</small></span></div>
   <div><i className="bi bi-person-vcard" aria-hidden="true"/><span><strong>2. เชื่อมต่อบัญชีร้าน</strong><small>ใช้ Stripe-hosted onboarding ไม่เก็บ Secret Key ของร้าน</small></span></div>
   <div><i className="bi bi-bank" aria-hidden="true"/><span><strong>3. Stripe จ่ายเงินให้ร้าน</strong><small>รอบจ่ายเงินจริงขึ้นกับ Stripe และธนาคารของร้าน</small></span></div>
  </div>
  <div className="stripe-connect-delivery-foot">
   <div className="stripe-connect-delivery-foot-note"><i className="bi bi-info-circle" aria-hidden="true"/> {data?.connectedCheckoutPublicEnabled?"พร้อมทดสอบรับชำระผ่าน Stripe Connect Sandbox เท่านั้น":"ยังไม่เปิดรับเงินจากลูกค้าผ่าน Stripe Connect"} ส่วนค่า Platform และส่วนแบ่งรายวันยังเรียกเก็บผ่าน Invoice M7 ตามเดิม</div>
   <div className="stripe-connect-delivery-actions">
    <button type="button" onClick={refresh} className="stripe-connect-delivery-refresh"><i className="bi bi-arrow-clockwise" aria-hidden="true"/> ตรวจสถานะอีกครั้ง</button>
    {!canOnboard&&<button type="button" className="stripe-connect-delivery-start" disabled title="Stripe Connect Sandbox Onboarding ยังไม่เปิดใช้งานสำหรับร้านนี้"><i className="bi bi-lock" aria-hidden="true"/> เชื่อมต่อ Stripe</button>}
   </div>
  </div>
 </section>;
}
