import {useEffect,useMemo,useRef,useState} from "react";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
import {generatePromptPayPayload} from "@/utils/promptPay";
import {qrDataUrl} from "@/utils/localQr";
import {ThaiPaymentQR,ThaiPaymentProgress} from "@/components/ThaiPaymentQR";
import {uploadPublicPaymentSlip} from "@/data/publicStorefrontData";
import {slipUploadPercent,slipUploadAnimatedPercent,slipUploadDisplayHoldMs} from "@/utils/slipUploadProgress.mjs";
import "@/ui/companion-qr.css";
import { classifyLateSlipFailure } from "@/utils/lateSlipFailure.mjs";
import parityTranslations from "@/i18n/parity-translations.json";
const qrStatus=httpsCallable(functions,"getPublicCompanionQrState",{timeout:18000});
export function startInitialCompanionQrRead(tenantId,orderId){
 // A single authoritative request may overlap the receipt's Firestore
 // reads. No cached payment permission: expire the result before use.
 return {tenantId,orderId,promise:qrStatus({tenantId,orderId}).then(response=>({response,receivedAt:Date.now()})).catch(()=>null)};
}
const submitLateSlip=httpsCallable(functions,"submitPublicCompanionLateSlip",{timeout:70000});
const capKey=(tenantId,orderId)=>"penguin:companion-qr-cap:"+tenantId+":"+orderId;
const validCap=token=>/^[a-f0-9]{64}$/.test(token||"");
export function CompanionConfirmedQr({tenant,order,orderId,t,initialQrRead,onReviewStateChange,onInitialReady,onNoticeStateChange,onToast=()=>{}}){
 const [qrArtworkState,setQrArtworkState]=useState(null);
 const [noticeObserved,setNoticeObserved]=useState(false);
 const [server,setServer]=useState(null),[issue,setIssue]=useState(false),[now,setNow]=useState(Date.now());
 const [file,setFile]=useState(null),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState("");
 const stagedPath=useRef(""),lock=useRef(false),aliveRef=useRef(true);
 const [phase,setPhase]=useState("idle"),[progress,setProgress]=useState(0);
 const [preview,setPreview]=useState(""),[attempted,setAttempted]=useState(false),[submitted,setSubmitted]=useState(false);
 useEffect(()=>{aliveRef.current=true;return()=>{aliveRef.current=false}},[]);
 useEffect(()=>{
  if(!file){setPreview("");return;}
  const url=URL.createObjectURL(file);setPreview(url);
  return()=>URL.revokeObjectURL(url);
 },[file]);
 const [capability,setCapability]=useState("");
 const tenantId=tenant?.id||"";
 useEffect(()=>{
  let alive=true,timer,failures=0;
  setServer(null);setIssue(false);
  setNoticeObserved(false);
  if(!tenantId||!orderId||order?.paymentQrMode!=="confirmed_order_5m")return()=>{alive=false};
  const noticeKey="penguin:qr-observed:v1:"+tenantId+":"+orderId;
  let observed=false;
  try{observed=sessionStorage.getItem(noticeKey)==="1";}catch{}
  setNoticeObserved(observed);
  try{const cap=sessionStorage.getItem(capKey(tenantId,orderId))||"";setCapability(validCap(cap)?cap:"");}catch{setCapability("");}
  let first=initialQrRead?.tenantId===tenantId&&initialQrRead?.orderId===orderId?initialQrRead.promise:null;
  const refresh=async()=>{
   try{
    const hadFirst=Boolean(first);
    const prefetched=first?await first:null;
    first=null;
    if(hadFirst&&!prefetched)throw Error("QR_INITIAL_READ_FAILED");
    if(!alive)return;
    const fresh=prefetched&&Date.now()-prefetched.receivedAt<=3000;
    const response=fresh?prefetched.response:await qrStatus({tenantId,orderId});
    const receivedAt=fresh?prefetched.receivedAt:Date.now();
    const row=response?.data;
    if(!alive)return;
    if(!["confirmed_order_5m","invalid","resolved","none"].includes(row?.mode)||
      typeof row?.active!=="boolean"||typeof row?.canUploadSlip!=="boolean")throw Error("QR_STATE_UNCONFIRMED");
    observed=row.reason==="kitchen_admitted"||(row.active===true&&(observed||row.customerQRNoticeObserved===true));
    try{if(observed)sessionStorage.setItem(noticeKey,"1");else sessionStorage.removeItem(noticeKey);}catch{}
    setNoticeObserved(observed);
    failures=0;setServer({...row,_clientReceivedAt:receivedAt});setIssue(false);
   }catch{failures++;if(alive){setServer(null);setIssue(true);}}
   finally{if(alive)timer=window.setTimeout(refresh,failures?Math.min(30000,3000*2**Math.min(failures,4)):(document.visibilityState==="visible"?3000:6000));}
  };
  void refresh();
  return()=>{alive=false;window.clearTimeout(timer);};
 },[tenantId,orderId,order?.paymentQrMode,order?.paymentStatus,order?.paymentSlipPath,order?.status]);
 useEffect(()=>{
  if(!server?.active)return;
  const timer=window.setInterval(()=>setNow(Date.now()),1000);
  setNow(Date.now());
  return()=>window.clearInterval(timer);
 },[server?.active,server?.expiresAtUTC]);
 const expiration=new Date(server?.expiresAtUTC||"").getTime();
 const serverOffset=Number.isFinite(server?.serverNowMs)?server.serverNowMs-(server._clientReceivedAt||now):0;
 // The expiry is stored server-side. The client never writes it back.
 const seconds=server?.active&&Number.isFinite(expiration)?Math.max(0,Math.ceil((expiration-(now+serverOffset))/1000)):0;
 // Only signed server state may authorize a scannable QR. Never keep it
 // visible after a matched Android observation admitted the order to kitchen.
 const observedUnverified=order?.companionKitchenRelease?.status==="admitted_unverified"
   || server?.reason==="kitchen_admitted";
 const displayQr=order?.paymentStatus==="pending_verification"&&
   order?.status==="pending"&&server?.active===true&&
   !observedUnverified&&!noticeObserved&&seconds>0&&!order?.paymentSlipPath;
 const qrPayload=useMemo(()=>{
   if(!displayQr||!server?.recipientId||!Number.isFinite(order?.totalAmount)||order.totalAmount<=0)return "";
   try{return generatePromptPayPayload(server.recipientId,order.totalAmount);}catch{return "";}
 },[displayQr,server?.recipientId,order?.totalAmount]);
 const qrImage=useMemo(()=>{
  if(!displayQr||!server?.recipientId||!Number.isFinite(order?.totalAmount)||order.totalAmount<=0)return "";
  try{return qrDataUrl(qrPayload,{size:320,margin:4});}catch{return "";}
 },[qrPayload]);
 const availableFallback=!submitted&&order?.paymentStatus==="pending_verification"&&server?.canUploadSlip===true&&!order?.paymentSlipPath;
 const pendingReview=order?.paymentStatus==="pending_verification"&&order?.status!=="cancelled";
 const showReview=pendingReview&&(availableFallback||submitted||Boolean(order?.paymentSlipPath));
 useEffect(()=>{
  onReviewStateChange?.({orderId,visible:showReview});
 },[orderId,showReview,onReviewStateChange]);
 // A real QR is ready only after the composed PNG has loaded. A confirmed
 // fallback/resolved/error state also ends the initial wait, without inventing
 // a QR or resetting the server expiry. Later polling does not reopen it.
 const artworkReady=qrArtworkState?.payload===qrPayload&&
   qrArtworkState?.recipient===(server?.recipientName||"")&&
   (qrArtworkState?.ready===true||qrArtworkState?.error===true);
 useEffect(()=>{
  if(!tenantId||!orderId)return;
  onNoticeStateChange?.({key:tenantId+":"+orderId,observed:noticeObserved,qrVisible:displayQr&&Boolean(qrImage)&&artworkReady&&qrArtworkState?.ready===true});
 },[tenantId,orderId,noticeObserved,displayQr,qrImage,artworkReady,qrArtworkState,onNoticeStateChange]);
 useEffect(()=>{
  if(!tenantId||!orderId)return;
  if(issue||showReview||noticeObserved||(server&&(!server.active||observedUnverified||
     (displayQr&&(!qrImage||artworkReady))))){
   onInitialReady?.(tenantId+":"+orderId);
  }
 },[tenantId,orderId,server,issue,showReview,noticeObserved,displayQr,qrImage,artworkReady,observedUnverified,onInitialReady]);
 const chooseFile=async selected=>{
  if(!selected||lock.current||attempted||submitted||!availableFallback||!validCap(capability))return;
  if(!/\.(?:jpe?g|png|webp)$/i.test(selected.name||"")||!["image/jpeg","image/png","image/webp"].includes(selected.type)||selected.size<=0||selected.size>8*1024*1024){
   setFeedback("รองรับสลิป JPG, PNG หรือ WebP ขนาดไม่เกิน 8 MB");return;
  }
  lock.current=true;stagedPath.current="";setFile(selected);setFeedback("");
  setProgress(0);setPhase("uploading");
  const started=Date.now();let observed=0;
  const timer=window.setInterval(()=>{
   if(aliveRef.current)setProgress(slipUploadAnimatedPercent(observed,Date.now()-started));
  },80);
  try{
   const upload=await uploadPublicPaymentSlip(tenant,selected,orderId,{
    onUploadProgress:event=>{const n=slipUploadPercent(event);if(n!==null)observed=Math.max(observed,n);}
   });
   if(!upload?.path)throw Error("COMPANION_SLIP_UPLOAD_UNCONFIRMED");
   observed=99;
   await new Promise(resolve=>window.setTimeout(resolve,slipUploadDisplayHoldMs(started)));
   if(aliveRef.current){stagedPath.current=upload.path;setProgress(100);setPhase("finished");}
  }catch{
   if(aliveRef.current){setPhase("error");setFeedback("อัปโหลดไม่สำเร็จ กรุณาเลือกสลิปใหม่");}
  }finally{window.clearInterval(timer);lock.current=false;}
 };
 const clearFile=()=>{
  if(lock.current||attempted)return;
  stagedPath.current="";setFile(null);setProgress(0);setPhase("idle");setFeedback("");
 };
 const submit=async()=>{
  if(lock.current||!file||phase!=="finished"||!stagedPath.current||!availableFallback||!validCap(capability))return;
  lock.current=true;setBusy(true);setAttempted(true);setFeedback("");
  try{
   const result=await submitLateSlip({tenantId,orderId,capability,slipPath:stagedPath.current});
   if(result?.data?.ok!==true||result?.data?.paymentVerified!==false||result?.data?.kitchenReleased!==false||result?.data?.status!=="pending_manual_review")throw Error("COMPANION_SLIP_REVIEW_UNCONFIRMED");
   setFeedback("แนบสลิปแล้ว รอแคชเชียร์ตรวจสอบยอดเงินจริง กรุณาอย่าโอนเงินซ้ำ");
   onToast("ส่งสลิปเพื่อตรวจสอบเรียบร้อยแล้ว");
   setSubmitted(true);setServer(null);setFile(null);setPhase("idle");setProgress(0);
   try{sessionStorage.removeItem(capKey(tenantId,orderId));}catch{}
   setCapability("");
  }catch(error){
   const failure=classifyLateSlipFailure(error);
   if(failure==="duplicate"||failure==="invalid"){
    const key=failure==="duplicate"?"slip_duplicate":"slip_invalid";
    const message=t?.("delivery.checkout.payment."+key)||parityTranslations.th.delivery.checkout.payment[key];
    // Definitive server rejection: allow replacement, never release the
    // existing hash claim or change the order/payment state.
    stagedPath.current="";setAttempted(false);setFile(null);setProgress(0);setPhase("idle");
    setFeedback(message);onToast(message,"error");
   }else{
    // Ambiguous network/server response: retry the SAME path (idempotent).
    // Do not permit replacing evidence until the server confirms rejection.
    setFeedback("ยังไม่สามารถยืนยันการรับสลิปได้ กรุณาตรวจสอบรายการอีกครั้ง ก่อนส่งซ้ำ");
    onToast("ยังไม่ยืนยันการรับสลิป กรุณาลองใหม่","error");
   }
  }finally{lock.current=false;setBusy(false);}
 };
 if(!tenantId||order?.paymentQrMode!=="confirmed_order_5m"||!pendingReview)return null;
 const displayedBillNumber=/^B[0-9]{6}-(?:[0-9]{5,10}|L[0-9A-F]{12})$/.test(String(order?.billNo||""))
  ?String(order.billNo):String(order?.billNo||order?.id||orderId||"").slice(0,12).toUpperCase();
 return <>
 {!showReview&&!noticeObserved&&<section className="card" id="customerConfirmedPromptPayQR" role="region" aria-label="สแกนจ่าย PromptPay" data-companion-confirmed-qr>
  <div className="confirmed-qr-header">
   <span className="confirmed-qr-icon"><i className="bi bi-qr-code-scan" aria-hidden="true"/></span>
   <div><h2>สแกนจ่าย PromptPay</h2><small>เลขที่บิล {displayedBillNumber}</small></div>
  </div>
  <div className="confirmed-qr-body">
   {!server&&<small className="confirmed-qr-status" role={issue?"alert":"status"}>{issue?"ยังไม่สามารถตรวจสอบสถานะ QR จากเซิร์ฟเวอร์ได้ กรุณาลองรีเฟรชอีกครั้ง":"กำลังตรวจสอบ QR จากเซิร์ฟเวอร์…"}</small>}
   {displayQr&&qrImage&&<ThaiPaymentQR payload={qrPayload} imageId="confirmedOrderPromptPayQR"
      amount={Number(order.totalAmount).toLocaleString("th-TH",
        {minimumFractionDigits:2,maximumFractionDigits:2})+" บาท"}
      recipient={server.recipientName} onArtworkStateChange={setQrArtworkState} alt="QR PromptPay ของร้านสำหรับคำสั่งซื้อนี้"
      renderAfter={cardImage=><>
        <div className="confirmed-qr-expiry">
          <span><i className="bi bi-clock" aria-hidden="true"/> เวลาที่เหลือ</span>
          <div id="customerScanQRCountdown" role="timer" aria-live="off">{String(Math.floor(seconds/60)).padStart(2,"0")}:{String(seconds%60).padStart(2,"0")}</div>
        </div>
        {cardImage?<a className="btn confirmed-qr-save" href={cardImage}
          download={"promptpay-order-"+displayedBillNumber.replace(/[^a-zA-Z0-9_-]/g,"").slice(0,40)+".png"}><i className="bi bi-download app-icon" aria-hidden="true"/> บันทึกภาพ QR</a>:
          <button className="btn confirmed-qr-save" type="button" disabled><i className="bi bi-download app-icon" aria-hidden="true"/> บันทึกภาพ QR</button>}
      </>}/>}
   {server?.reason==="pilot_disabled"&&<small className="companion-qr-error" role="alert">ระบบ QR ทดสอบปิดใช้งานชั่วคราว กรุณาติดต่อร้านค้าเพื่อให้เจ้าหน้าที่ตรวจสอบ</small>}
   {observedUnverified&&<ThaiPaymentProgress amount={Number(order?.totalAmount||0)
    .toLocaleString("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2})+" บาท"}/>}
   {observedUnverified&&<small className="confirmed-qr-status" role="status">มีรายการแจ้งเงินเข้าและรับเข้าครัวเบื้องต้นแล้ว
    แต่ยังไม่ใช่ธนาคารยืนยันชำระ และยังไม่เรียกผู้จัดส่ง</small>}
   {server?.mode==="resolved"&&<small className="confirmed-qr-status" role="status">สถานะการชำระเงินของรายการนี้เปลี่ยนแล้ว กรุณาตรวจสอบข้อมูลด้านล่าง</small>}
   {!displayQr&&server?.mode==="confirmed_order_5m"&&!availableFallback&&!observedUnverified&&<small className="confirmed-qr-status" role="status">อยู่ระหว่างตรวจหลักฐานการชำระเงิน กรุณาตรวจสอบกับร้านค้า</small>}
   {displayQr&&!qrImage&&<small className="companion-qr-error" role="alert">ข้อมูล QR ไม่ครบถ้วน กรุณาติดต่อร้านค้า</small>}
   {server?.mode==="invalid"&&<small className="companion-qr-error">ข้อมูล QR ไม่ครบถ้วน กรุณาติดต่อร้านค้า</small>}
  </div>
 </section>}
 {availableFallback&&<section className="card delivery-payment-review-card" id="customerOriginalSlipUpload">
    <h3 style={{margin:"0 0 12px"}}>แนบสลิปการชำระเงิน</h3>
     <p>ระบบตรวจไม่พบธุรกรรมการโอนเงินของออเดอร์ของท่าน กรุณาแนบสลิปต้นฉบับด้านล่างแล้วกดตรวจสอบอีกครั้ง</p>
    {capability?<div id="customerRetrySlipPanel">
      <div className="payment-slip-wrap customer-retry-slip-wrap">
        <label htmlFor="customerRetrySlipFile" className="customer-retry-slip-label">แนบสลิปต้นฉบับของการโอนครั้งนี้ (ไม่ต้องชำระซ้ำ) *</label>
        <div className={"payment-slip-dropzone"+(file?" has-file":"")} id="customerRetrySlipDropzone"
          onDragOver={event=>{if(!file&&!busy)event.preventDefault();}}
          onDrop={event=>{event.preventDefault();if(!file&&!busy)void chooseFile(event.dataTransfer.files?.[0]);}}>
          <input id="customerRetrySlipFile" type="file" accept="image/jpeg,image/png,image/webp" aria-label="แนบสลิปต้นฉบับ"
            disabled={busy||Boolean(file)||attempted} onChange={event=>{const selected=event.target.files?.[0];event.target.value="";void chooseFile(selected);}}/>
          {!file?<div className="payment-slip-content"><div className="payment-slip-icon">+</div>
            <div className="payment-slip-title">แตะเพื่อแนบสลิป หรือวางไฟล์มาวาง</div>
            <div className="payment-slip-help">รองรับรูปจากกล้องและคลังรูป · ไม่เกิน 8 MB</div></div>:
            <div className="payment-slip-preview">{preview&&<img src={preview} alt="ตัวอย่างสลิปที่เลือกใหม่"/>}
              <div className="payment-slip-meta"><span className="customer-retry-file-name">{file.name}</span><span>{(file.size/1024/1024).toFixed(2)} MB</span></div></div>}
        </div>
        {file&&phase==="finished"&&!attempted&&<button id="customerRetrySlipRemove" type="button" className="btn btn-sm payment-slip-remove-icon"
          aria-label="ลบภาพสลิปที่เลือก" onClick={clearFile}><svg className="app-icon" aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></button>}
      </div>
      {file&&<div className="customer-retry-upload-progress" id="customerRetryUploadProgress">
        <div className="customer-retry-upload-track" role="progressbar" aria-label="ความคืบหน้าอัปโหลดสลิป" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className={"customer-retry-upload-fill progress-bar-striped"+(progress===100?" full":"")} style={{width:progress+"%"}}/>
          <span className={"customer-retry-upload-progress-text"+(progress===0?" is-zero":"")}>{progress}%</span>
        </div>
        {phase==="error"&&<button type="button" className="btn btn-sm" onClick={clearFile}>เลือกสลิปใหม่</button>}
        <small>{phase==="finished"?"อัปโหลดไฟล์แล้ว ยังไม่ถือว่าชำระเงินสำเร็จ":"อัปโหลดสลิปต้นฉบับ"}</small>
      </div>}
      <div className="delivery-payment-review-actions">
        <button id="customerRetrySlipSubmit" type="button" className="btn btn-primary" disabled={phase!=="finished"||busy} onClick={submit}>
          <i className={"bi "+(busy?"bi-hourglass-split":"bi-send-check")+" app-icon"} aria-hidden="true"/>
          <span>{busy?"กำลังส่งข้อมูลเพื่อตรวจสอบ…":"ยืนยันส่งสลิปที่อัปโหลดแล้วเพื่อตรวจสอบ"}</span>
        </button>
      </div>
    </div>:<small className="companion-qr-error">ไม่พบสิทธิ์แนบสลิปของรายการนี้ในเบราว์เซอร์ กรุณาติดต่อร้านค้าพร้อมเลขรายการ</small>}
   {feedback&&<small role="status">{feedback}</small>}
   </section>}
   {showReview&&!availableFallback&&<section className="card delivery-payment-review-card" role="status">
     {feedback||"ได้รับหลักฐานแล้ว รอตรวจสอบการชำระเงิน"}
   </section>}
 </>;
}
