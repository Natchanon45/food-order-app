import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
import {ThaiPaymentQR,ThaiPaymentProgress,rememberThaiPaymentObservation} from "./ThaiPaymentQR";
import {platformBankPromptPayPayload} from "@/utils/promptPay";
import {sweetConfirm} from "./sweetDialog";
import "@/ui/bankalert-stripe-wallet.css";
import "@/ui/platform-collection.css";

const validReference=x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x||"");
const money=n=>Number(n/100).toLocaleString("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2});
const callTopup=payload=>httpsCallable(functions,"platformPromptPayWalletTopup")(payload).then(r=>r.data);

export function PlatformLineWalletTopup({approved=false,onCredited,initialLoad=null}){
 const hasPreload=Boolean(initialLoad?.loaded);
 const preloadedData=hasPreload&&!initialLoad.error&&initialLoad.data?.paymentMethod==="line_companion"?initialLoad.data:null;
 const preloadedItem=preloadedData?.pendingRequest||null;
 const [info,setInfo]=useState(()=>preloadedData);
 const [amount,setAmount]=useState(()=>validReference(preloadedItem?.referenceId)&&preloadedItem?.status==="pending"&&Number.isSafeInteger(Number(preloadedItem?.amountSatang))?(Number(preloadedItem.amountSatang)/100).toFixed(2):"300");
 const [ref,setRef]=useState(()=>validReference(preloadedItem?.referenceId)?preloadedItem.referenceId:"");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(()=>hasPreload&&!preloadedData?"ยังไม่สามารถตรวจสอบสถานะคำขอเติมเครดิตได้ กรุณาลองใหม่":"");
 const [uncertain,setUncertain]=useState(()=>Boolean(hasPreload&&!preloadedData));
 const [now,setNow]=useState(Date.now());
 const [clock,setClock]=useState(()=>{
  if(!preloadedData)return {offset:0,retryUntil:0};
  const local=Date.now(),remote=Date.parse(preloadedData.serverUTC||"");
  return {offset:Number.isFinite(remote)?remote-local:0,retryUntil:local+Math.max(0,Number(preloadedData.retryAfterSeconds)||0)*1000};
 });
 const [amountBlocked,setAmountBlocked]=useState(0);
 const lastRequest=useRef(preloadedItem);
 const [paymentHold,setPaymentHold]=useState(null);
 useEffect(()=>{if(!paymentHold)return;const timer=setTimeout(()=>setPaymentHold(null),1800);return()=>clearTimeout(timer);},[paymentHold]);
 const updateInfo=useCallback(data=>{
  const prev=lastRequest.current,next=data.pendingRequest;
  if(prev?.status==="pending"&&next?.status==="approved"&&prev.referenceId===next.referenceId&&next.linePaymentMatched===true){
   setPaymentHold({key:next.referenceId,amount:next.amountSatang});
  }
  lastRequest.current=next;
  const local=Date.now(),remote=Date.parse(data.serverUTC||"");
  const offset=Number.isFinite(remote)?remote-local:0;
  setClock({offset,retryUntil:local+Math.max(0,Number(data.retryAfterSeconds)||0)*1000});
  setNow(local);setInfo(data);
 },[]);
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const paidRef=useRef("");
 const onCreditedRef=useRef(onCredited);
 onCreditedRef.current=onCredited;
 const refresh=useCallback(async()=>{
  try{
   const data=await callTopup({action:"read"});
   if(data?.paymentMethod!=="line_companion")throw Error("LINE_WALLET_STATUS_UNTRUSTED");
   updateInfo(data);
   const item=data.pendingRequest;
   if(validReference(item?.referenceId)){
    setRef(item.referenceId);
    if(item.status==="pending"&&Number.isSafeInteger(Number(item.amountSatang)))setAmount((Number(item.amountSatang)/100).toFixed(2));
    if(item.status==="approved"&&paidRef.current!==item.referenceId){
     paidRef.current=item.referenceId;
     if(typeof onCreditedRef.current==="function")void onCreditedRef.current();
    }
   }
   setUncertain(false);setError("");return data;
  }catch{setError("ยังไม่สามารถตรวจสอบสถานะคำขอเติมเครดิตได้ กรุณาลองใหม่");setUncertain(true);}
 },[updateInfo]);
 useEffect(()=>{
  if(initialLoad?.loaded)return;
  void refresh();
 },[initialLoad?.loaded,refresh]);
 const current=info?.pendingRequest;
 const pending=current?.status==="pending";
 const observed=pending&&rememberThaiPaymentObservation("topup",current.referenceId,current.linePaymentObserved);
 const left=pending?Math.max(0,Math.ceil((Date.parse(current.expiresUTC)-now-clock.offset)/1000)):0;
 const retryLeft=Math.max(0,Math.ceil((Math.max(clock.retryUntil,amountBlocked)-now)/1000));
 const countdown=seconds=>String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
 const expired=["expired","canceled","failed"].includes(current?.status);
 const review=current?.status==="under_review";
 const locked=pending||retryLeft>0;
 const oldFailures=Array.isArray(info?.failedRequests)?info.failedRequests:[];
 useEffect(()=>{if(pending&&left===0)void refresh();},[pending,left,refresh]);
 const ready=approved&&info?.available===true;
 useEffect(()=>{
  if(!pending&&!review&&retryLeft<=0)return;
  const check=()=>{if(document.visibilityState==="visible")void refresh();};
  const timer=window.setInterval(check,5000);
  window.addEventListener("focus",check);
  return()=>{window.clearInterval(timer);window.removeEventListener("focus",check);};
 },[pending,review,retryLeft>0,refresh]);
 const amountSatang=useMemo(()=>{
  if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount))return null;
  const [whole,fraction=""]=amount.split(".");
  const cents=Number(whole)*100+Number((fraction+"00").slice(0,2));
  return Number.isSafeInteger(cents)&&cents>=1000&&cents<=99999999?cents:null;
 },[amount]);
 const request=async()=>{
  if(!ready||busy||locked||uncertain||amountSatang===null)return;
  const ok=await sweetConfirm("สร้างคำขอเติมเครดิตจำนวน "+money(amountSatang)+" บาท ระบบจะเพิ่มเครดิตให้หลังจากได้รับรายการชำระเงินแล้วเท่านั้น\nหากยังไม่สามารถดำเนินการได้สำเร็จให้ลองใหม่ภายหลัง โดยเว้นระยะดำเนินการ 15-20 นาที",{
   title:"ยืนยันคำขอเติมเครดิต Lalamove",type:"warning",
   confirmText:"สร้างคำขอ",confirmIcon:"qr-code",cancelText:"กลับ"});
  if(!ok)return;
  const id=validReference(ref)&&!current?ref:crypto.randomUUID();
  setRef(id);setBusy(true);setError("");
  try{
   const data=await callTopup({action:"create",amount,referenceId:id});
   if(data?.paymentMethod!=="line_companion"||
      !validReference(data?.pendingRequest?.referenceId)||data.pendingRequest.referenceId!==id||
      Number(data.pendingRequest.amountSatang)!==amountSatang)throw Error("LINE_TOPUP_CREATE_UNCONFIRMED");
   updateInfo(data);setUncertain(false);
  }catch(e){
   const msg=String(e?.message||"");
   if(msg.includes("TOPUP_AMOUNT_RESERVED")){
    setAmountBlocked(Date.now()+60000);
    setError("มียอดชำระจำนวนนี้รออยู่แล้ว กรุณาลองยอดอื่น (เช่น เติมเศษสตางค์) หรือรอสักครู่");
    return;
   }
   setUncertain(true);
   setError("ผลสร้างคำขอยังไม่ยืนยัน กรุณากดตรวจสถานะก่อนสร้างรายการใหม่ เพื่อป้องกันการรับเงินซ้ำ");
  }finally{setBusy(false);}
 };
 const cancel=async()=>{
  if(!pending||observed||!validReference(current?.referenceId)||busy)return;
  const ok=await sweetConfirm("ยืนยันยกเลิกคำขอเติมเครดิต? หากโอนเงินแล้ว กรุณาติดต่อผู้ดูแลระบบเพื่อตรวจสอบรายการนี้",{
   title:"ยืนยันการยกเลิกคำขอ",type:"warning",confirmText:"ยกเลิกคำขอ",
   confirmIcon:"x-circle",cancelText:"กลับ"});
  if(!ok)return;
  setBusy(true);setError("");
  try{
   const data=await callTopup({action:"cancel",referenceId:current.referenceId});
   if(data?.status!=="canceled")throw Error("CANCEL_UNCONFIRMED");
   setRef("");await refresh();
  }catch{setError("ยังยืนยันการยกเลิกไม่ได้ กรุณาตรวจสอบสถานะก่อนทำรายการใหม่");}
  finally{setBusy(false);}
 };
 const method=info?.receiver;
 const recipient=current&&pending?{
  accountType:current.receiverAccountType,accountNumber:current.receiverNumber,accountName:current.receiverName,
  promptPayType:current.promptPayType,promptPayId:current.promptPayId
 }:method||{};
 const qr=pending&&left>0?platformBankPromptPayPayload(recipient.accountType,recipient.promptPayType,recipient.promptPayId,Number(current.amountSatang)):"";
 const selected=info?.collectionMethod==="bank_transfer";
 if(!selected)return null;
 return <section className="admin-lalamove-wallet-topup bankalert-wallet-topup platform-line-topup" data-platform-line-wallet-topup
  aria-label="เติมเครดิต Lalamove">
  <div className="bankalert-wallet-heading">
   <div className="bankalert-wallet-heading-left">
    <span className="bankalert-wallet-heading-icon"><i className="bi bi-wallet2" aria-hidden="true"/></span>
    <div><strong>เติมเครดิต Lalamove</strong><small>QR พร้อมเพย์ / โอนเงิน</small></div>
   </div>
  </div>
  <div className={"bankalert-wallet-state "+(ready?"is-ready":"is-pending")}>
   <i className={"bi "+(ready?"bi-check-circle":"bi-exclamation-circle")} aria-hidden="true"/>
   <div><strong>{ready?(locked?"มีคำขอเติมเครดิตอยู่ / รอทำรายการใหม่":"พร้อมสร้างคำขอเติมเครดิต"):"ระบบรับเงินส่วนกลางยังไม่พร้อม"}</strong>
    <small>ระบบจะเพิ่มเครดิตหลังจากได้รับการยืนยันรายการชำระเงิน</small></div>
  </div>
  <div className="bankalert-wallet-form">
   <div className="bankalert-wallet-form-title"><div><strong>จำนวนเงินที่ต้องการเติม</strong>
     <small>สร้างคำขอแล้วโอนยอดให้ตรงกับจำนวนที่ระบุ</small></div><span className="bankalert-wallet-currency">THB</span></div>
   <label className="bankalert-wallet-amount"><span className="bankalert-wallet-amount-input-wrap">
     <span className="bankalert-wallet-baht-sign">฿</span>
     <input className="input admin-lalamove-wallet-amount-input" inputMode="decimal" aria-label="ยอดเติมเครดิต (บาท)"
      value={amount} onChange={e=>setAmount(e.target.value)}
      disabled={!ready||busy||locked||uncertain}/>
     <span className="bankalert-wallet-amount-unit">บาท</span>
   </span></label>
   <div className="bankalert-wallet-quick-amounts">
    {[100,200,300,500,1000].map(v=><button key={v} type="button" className={"bankalert-wallet-quick-amount "+(Number(amount)===v?"is-selected":"")}
      onClick={()=>setAmount(String(v))} disabled={!ready||busy||locked||uncertain}>฿{v.toLocaleString("th-TH")}</button>)}
   </div>
   <div className="bankalert-wallet-amount-summary"><span>{pending?"ยอดชำระตามคำขอ":"ยอดสำหรับคำขอใหม่"}</span><strong>฿{money(pending?Number(current.amountSatang):amountSatang??0)}</strong></div>
   {pending&&left>0&&current?<div className="platform-line-wallet-payment" role="status">
    <strong><i className="bi bi-hourglass-split" aria-hidden="true"/> {observed?"กำลังตรวจสอบการชำระเงิน":"รอชำระเงิน"}</strong>
    <small>เลขอ้างอิง: {current.referenceId}</small>
    <small>ยอดที่ต้องโอน: ฿{money(Number(current.amountSatang))}</small>
    <small>ชื่อผู้รับ: {recipient.accountName}</small>
    <small>เลขบัญชีธนาคาร: {recipient.accountNumber}</small>
    {qr?<div className="m7-platform-promptpay">
      <ThaiPaymentQR payload={qr} amount={money(Number(current.amountSatang))+" บาท"} recipient={recipient.accountName}
        processing={observed} alt="QR พร้อมเพย์สำหรับเติมเครดิต Lalamove"/>
      {!observed&&<small>ตรวจชื่อผู้รับก่อนโอน และอย่าสร้างคำขอใหม่ขณะรอ</small>}</div>:null}
    <div className="platform-topup-countdown"><span>กรุณาชำระเงินภายใน</span><strong data-topup-expiry>{countdown(left)}</strong></div>
   </div>:null}
   {paymentHold?.key===current?.referenceId&&current?.status==="approved"?<ThaiPaymentProgress settled amount={money(paymentHold.amount)+" บาท"}/>:null}
   {current?.status==="approved"?<p className="platform-line-wallet-success" role="status">
    <i className="bi bi-check-circle-fill" aria-hidden="true"/> เติมเครดิตสำเร็จแล้ว · ฿{money(current.amountSatang)} · {current.referenceId}</p>:null}
   {(expired||pending&&left===0)&&<div className="platform-topup-failed" role="status">
    <strong><i className="bi bi-exclamation-circle" aria-hidden="true"/> ชำระเงินไม่สำเร็จ</strong>
    <small>เลขอ้างอิง: {current.referenceId}</small>
    <small>ยอดเงินคำขอนี้: ฿{money(current.amountSatang)}</small>
    <small>ยังไม่ได้รับการยืนยันการชำระเงิน กรุณาติดต่อผู้ดูแลระบบหากชำระเงินแล้ว</small>
   </div>}
   {oldFailures.length>0&&<details className="platform-topup-failed"><summary>คำขอเติมเครดิตก่อนหน้า ({oldFailures.length})</summary>
    {oldFailures.map(item=><div key={item.referenceId} className="platform-topup-failed"><strong>฿{money(item.amountSatang)} · ชำระเงินไม่สำเร็จ</strong><small>{item.referenceId}</small></div>)}
   </details>}
   {review&&<p className="platform-topup-countdown" role="status"><i className="bi bi-clock" aria-hidden="true"/> อยู่ระหว่างการตรวจสอบข้อมูล · ฿{money(current.amountSatang)} · {current.referenceId}</p>}
   {!pending&&retryLeft>0&&<div className="platform-topup-countdown" role="status"><span>สามารถสร้างคำขอใหม่ได้อีกครั้งใน</span><strong data-topup-retry>{countdown(retryLeft)}</strong></div>}
   {error?<p role="alert" className="bankalert-wallet-error">{error}</p>:null}
   <div className="bankalert-wallet-actions">
    {!pending?<button type="button" className="btn btn-primary bankalert-wallet-primary"
      onClick={()=>void request()} disabled={!ready||busy||locked||uncertain||amountSatang===null}>
      <i className="bi bi-qr-code" aria-hidden="true"/>{busy?"กำลังสร้าง…":"สร้าง QR / คำขอเติมเครดิต"}</button>:null}
    <button type="button" className="btn bankalert-wallet-secondary" disabled={busy} onClick={()=>void refresh()}>
     <i className="bi bi-arrow-clockwise" aria-hidden="true"/> ตรวจสถานะ</button>
    {pending&&left>0?<button type="button" className="btn bankalert-wallet-cancel" disabled={busy||observed} onClick={()=>void cancel()}>
      <i className="bi bi-x-circle" aria-hidden="true"/> ยกเลิกคำขอ</button>:null}
   </div>
  </div>
 </section>;
}
