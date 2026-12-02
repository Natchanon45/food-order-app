import {useEffect,useMemo,useState} from "react";
import {ThaiPaymentQR,ThaiPaymentProgress} from "@/components/ThaiPaymentQR";
import {generatePromptPayPayload} from "@/utils/promptPay";
import {qrDataUrl} from "@/utils/localQr";
import "@/ui/quick-order-electronic-payment.css";
export function QuickOrderPaymentPanel({payment,error="",money,customer=false}){
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{setNow(Date.now());const i=setInterval(()=>setNow(Date.now()),500);return()=>clearInterval(i);},[payment?.orderId]);
 const remaining=Math.max(0,Math.ceil((Number(payment?.expiresAtMs||0)-now)/1000));
 const payable=payment?.payable===true&&!error&&remaining>0;
 const qr=useMemo(()=>{
  if(!payable||payment.method!=="stripe_connect"||payment.environment!=="test")return "";
  try{
   const u=new URL(payment.checkoutUrl||"");
   if(u.origin!=="https://asia-southeast1-chat-45754.cloudfunctions.net"||u.pathname!=="/openQuickOrderPayment"||!/^[a-f0-9]{48}$/.test(u.searchParams.get("k")||"")||[...u.searchParams.keys()].length!==1)return "";
   return qrDataUrl(u.href,{size:480,margin:4});
  }catch{return "";}
 },[payable,payment?.method,payment?.checkoutUrl,payment?.environment]);
 const payload=useMemo(()=>{
  if(!payable||payment.method!=="promptpay")return "";
  try{return generatePromptPayPayload(payment.recipientId,payment.amount);}catch{return "";}
 },[payable,payment?.method,payment?.recipientId,payment?.amount]);
 if(!payment)return null;
 const amount=money(payment.amount)+" บาท",state=payment.state;
 // The customer confirmation is a terminal, server-verified presentation
 // only. Keep the cashier panel and all payment decisions unchanged.
 if(customer&&payment.terminalVerified===true&&state==="paid"){
  return <section className="quick-electronic-payment quick-electronic-payment--customer quick-electronic-payment--settled" aria-live="polite">
   <div className="quick-electronic-success">
    <div className="quick-electronic-success-icon"><i className="bi bi-check-lg" aria-hidden="true"/></div>
    <strong className="quick-electronic-success-title">ชำระเงินสำเร็จ</strong>
    <div className="quick-electronic-success-details">
     <span>เลขที่บิล {payment.billNo}</span>
     <span><i className={payment.method==="stripe_connect"?"bi bi-credit-card":"bi bi-qr-code"} aria-hidden="true"/> {payment.method==="stripe_connect"?"Stripe (Sandbox)":"PromptPay / โอนเงิน"}</span>
    </div>
   </div>
  </section>;
 }

 const showTimer=payable&&Boolean(qr||payload);
 const countdown=<span className="quick-electronic-countdown"><span>เวลาที่เหลือ</span><strong>{String(Math.floor(remaining/60)).padStart(2,"0")}:{String(remaining%60).padStart(2,"0")}</strong></span>;

 return <section className={"quick-electronic-payment"+(customer?" quick-electronic-payment--customer":"")} aria-live="polite">
  <div className="quick-electronic-bill"><span>เลขที่บิล {payment.billNo}</span>{customer?(showTimer&&countdown):<strong>{amount}</strong>}</div>
  {payment.terminalVerified&&state==="paid"?<div className="quick-electronic-confirmed"><i className="bi bi-check-circle-fill" aria-hidden="true"/><strong>ชำระเงินสำเร็จ</strong></div>:
   payment.terminalVerified? <div className="quick-electronic-review">รายการชำระถูกปิดแล้ว</div>:
   error?<div className="quick-electronic-review" role="status">ไม่สามารถตรวจสอบสถานะล่าสุดได้ กรุณาอย่าชำระเงินซ้ำ</div>:
   state==="observed"?<ThaiPaymentProgress amount={customer?undefined:amount} reviewMessage="ตรวจพบแจ้งเงินเข้า กรุณารอแคชเชียร์ยืนยันรับเงินจริง"/>:
   payable&&qr?<div className="quick-electronic-stripe">
    <div className="quick-electronic-stripe-head">stripe <span>Sandbox</span></div>
    <img src={qr} alt="QR สำหรับเปิด Stripe Checkout (Sandbox)" width="480" height="480"/>
    <strong>สแกนเพื่อชำระเงินผ่าน Stripe</strong>
    <small>PromptPay / บัตรเครดิตหรือเดบิต · ทดสอบเท่านั้น</small>
   </div>:payable&&payload?<div className="quick-electronic-artwork-slot"><ThaiPaymentQR payload={payload} amount={amount} recipient={payment.recipientName} compact={customer}/></div>:
   <div className="quick-electronic-review" role="status"><i className="bi bi-hourglass-split" aria-hidden="true"/> {state==="reserved"?"กำลังตรวจสอบรายการชำระเงิน":"อยู่ระหว่างการตรวจสอบข้อมูล"}<small>กรุณาอย่าชำระเงินซ้ำ</small></div>}
  {!customer&&showTimer&&countdown}
  {!customer&&payable&&qr&&<a className="btn" href={payment.checkoutUrl} target="_blank" rel="noopener noreferrer"><i className="bi bi-box-arrow-up-right app-icon" aria-hidden="true"/><span>เปิด Stripe Checkout (Sandbox)</span></a>}
 </section>;
}
