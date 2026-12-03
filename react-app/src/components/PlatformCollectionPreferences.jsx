import {useEffect,useState} from "react";
import {Link} from "react-router-dom";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
import {loadPlatformReceiptReceiver} from "@/data/platformReceiptReceiver";
import {sweetConfirm} from "./sweetDialog";
import {PlatformCompanionPairing} from "./PlatformCompanionPairing";
import "@/ui/platform-collection.css";

const options=[
 {value:"bank_transfer",title:"QR พร้อมเพย์ / โอนเงิน",icon:"bi-qr-code",detail:"รับโอนเข้าบัญชีส่วนกลางและจับคู่แจ้งเงินเข้า LINE ผ่าน PG Connect โดยเก็บหลักฐานทุกครั้ง"},
 {value:"stripe",title:"Stripe",icon:"bi-credit-card",detail:"ชำระค่าบริการ ส่วนแบ่งรายวัน และเติมเครดิต Lalamove ผ่าน Stripe โดยรับผลยืนยันจาก Webhook"},
];
export function PlatformCollectionPreferences(){
 const [snapshot,setSnapshot]=useState(null);
 const [choice,setChoice]=useState("");
 const [busy,setBusy]=useState(false);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [uncertain,setUncertain]=useState(false);
 const [receiverReady,setReceiverReady]=useState(false);
 const [receiverChecked,setReceiverChecked]=useState(false);
 const [pairingCount,setPairingCount]=useState(0);
 const [noticeCount,setNoticeCount]=useState(0);
 const [stripeReady,setStripeReady]=useState(false);
 const [savedMethod,setSavedMethod]=useState("");
 const reload=async()=>{
  setLoading(true);setError("");
  try{
   const {data}=await httpsCallable(functions,"getPlatformPaymentCollection")({});
   const item=data?.item;
   if(!item||!["legacy","stripe","bank_transfer"].includes(item.selectedMethod)||
      !Number.isSafeInteger(Number(item.revision)))throw Error("INVALID_COLLECTION_READBACK");
   setSnapshot(item);
   setChoice(item.configured?item.selectedMethod:"stripe");
   const [receiver,stripe]=await Promise.allSettled([
    loadPlatformReceiptReceiver(),
    httpsCallable(functions,"getPlatformStripeWalletLiveStatus")({verify:true}),
   ]);
   if(receiver.status==="fulfilled"){
    const r=receiver.value?.receiver||{};
    setReceiverReady(Boolean(r.accountType&&r.accountNumber&&(r.accountNameTH||r.accountNameEN)));
    setReceiverChecked(true);
   }else setReceiverChecked(false);
   setStripeReady(stripe.status==="fulfilled"&&stripe.value?.data?.mode==="live"&&stripe.value.data.accountVerified===true&&stripe.value.data.webhookReady===true&&stripe.value.data.checkoutEnabled===true);
   setUncertain(false);
  }catch{setSnapshot(null);setStripeReady(false);setReceiverChecked(false);setError("ยังอ่านการตั้งค่าช่องทางรับเงินจาก Server ไม่ได้ กรุณาตรวจสอบการเชื่อมต่อ");}
  finally{setLoading(false);}
 };
 useEffect(()=>{void reload();},[]);
 // Pairing changes collection readiness on the server. Refresh the
 // version-bound preference after pairing or revocation, without
 // silently saving or switching the payment method.
 useEffect(()=>{
  if(choice!=="bank_transfer"||
     snapshot?.storageReady!==true)return undefined;
  let active=true;
  httpsCallable(functions,"getPlatformPaymentCollection")({}).then(({data})=>{
   const current=data?.item;
   if(active&&current?.storageReady===true&&
      current.selectedMethod===snapshot.selectedMethod&&
      Number(current.revision)===Number(snapshot.revision)){
    setSnapshot(current);
   }
  }).catch(()=>{if(active)setSnapshot(old=>old?{...old,bankCollectionReady:false}:old);});
  return ()=>{active=false;};
 },[pairingCount,choice,snapshot?.storageReady,snapshot?.revision,snapshot?.selectedMethod]);
 const save=async()=>{
  if(busy||loading||uncertain||snapshot?.storageReady!==true||
    !["stripe","bank_transfer"].includes(choice)||snapshot?.selectedMethod===choice)return;
  const ok=await sweetConfirm(
   choice==="bank_transfer"
    ?"ยืนยันใช้ QR พร้อมเพย์/โอนเงิน และอนุมัติจากยอดแจ้งเงินเข้า LINE ผ่าน PG Connect? LINE แจ้งเตือนไม่ใช่ Stripe Webhook หรือการยืนยันโดยธนาคาร ระบบจะตรวจยอด บัญชีรับเงิน เวลา และไม่อนุมัติเมื่อรายการซ้ำหรือกำกวม"
    :"ยืนยันเลือก Stripe เป็นช่องทางรับชำระของ Platform? รายการที่ชำระค้างอยู่ยังต้องตรวจสถานะจากผู้ให้บริการและทะเบียน Invoice เดิมก่อน",
   {title:"เปลี่ยนช่องทางรับเงินของ Platform",type:"warning",confirmText:"ยืนยันการตั้งค่า",cancelText:"กลับ",confirmIcon:"shield-check"});
  if(!ok)return;
  setBusy(true);setError("");
  try{
   const {data}=await httpsCallable(functions,"updatePlatformPaymentCollection")({selectedMethod:choice,expectedRevision:Number(snapshot.revision||0)});
   if(data?.item?.selectedMethod!==choice||Number(data.item?.revision)!==Number(snapshot.revision||0)+1)throw Error("COLLECTION_WRITE_UNCONFIRMED");
   const verified=await httpsCallable(functions,"getPlatformPaymentCollection")({});
   if(verified.data?.item?.selectedMethod!==choice||Number(verified.data?.item?.revision)!==Number(data.item.revision))throw Error("COLLECTION_READBACK_UNCONFIRMED");
   setSnapshot(verified.data.item);
   setSavedMethod(choice);
  }catch(e){
   setUncertain(true);
   const msg=String(e?.message||"");
   setError(msg.includes("COLLECTION_REVISION_CONFLICT")?"การตั้งค่าเปลี่ยนจากอีกหน้าต่างแล้ว กรุณารีเฟรชก่อนบันทึกใหม่":
    "ยังยืนยันผลการบันทึกไม่ได้ ระบบล็อกการบันทึกซ้ำไว้จนกว่าจะรีเฟรชและตรวจสถานะล่าสุด");
  }finally{setBusy(false);}
 };
 return <section className="card platform-collection-settings" id="platformCollectionSettings" aria-label="ช่องทางรับชำระของ Platform">
  <div className="platform-collection-heading">
   <span className="platform-collection-heading-icon"><i className="bi bi-cash-stack" aria-hidden="true"/></span>
   <div><h2>ช่องทางรับชำระค่าบริการ Platform</h2>
     <p>กำหนดช่องทางหลักสำหรับค่าบริการ Platform ส่วนแบ่งรายวัน และการเติมเครดิต Lalamove ของทุกร้านค้า</p></div>
  </div>
  {error?<p role="alert" className="platform-collection-warning">{error}</p>:null}
  {loading?<p role="status">กำลังอ่านการตั้งค่าจาก Server…</p>:<>
   <div className="platform-collection-choices" role="radiogroup" aria-label="เลือกช่องทางรับเงิน">
    {options.map(option=><label className={"platform-collection-choice"+(choice===option.value?" is-selected":"")} key={option.value}>
      <input type="radio" name="platformCollectionMethod" value={option.value} checked={choice===option.value}
       onChange={()=>setChoice(option.value)} disabled={busy||uncertain||!snapshot?.storageReady}/>
      <span className="platform-collection-choice-icon"><i className={"bi "+option.icon} aria-hidden="true"/></span>
      <span className="platform-collection-choice-text"><strong>{option.title}</strong><small>{option.detail}</small></span>
    </label>)}
   </div>
   {snapshot?.configured?<p className="platform-collection-status" role="status">
    <i className="bi bi-shield-check" aria-hidden="true"/> ค่าที่บันทึกบน Server: {snapshot.selectedMethod==="stripe"?"Stripe":"QR พร้อมเพย์ / โอนเงิน"}
    {" · "}เวอร์ชัน {snapshot.revision}
   </p>:<p className="platform-collection-status" role="status">ยังไม่ได้บันทึกช่องทางหลัก · กรุณาเลือกและบันทึกก่อนใช้งาน</p>}
   {choice==="bank_transfer"?<div className="platform-collection-setup" data-collection-bank-setup>
    <strong><i className="bi bi-bank" aria-hidden="true"/> ตั้งค่ารับโอนเงินส่วนกลาง</strong>
    <p>ใช้บัญชีรับเงินส่วนกลางที่ตั้งไว้ จับคู่ PG Connect กับ LINE ของธนาคาร ระบบจับคู่ยอดแจ้งเงินเข้ากับคำขอเติมเครดิต Lalamove ที่ตรวจสอบได้ ส่วน Invoice จะเปิดรับชำระเมื่อระบบพร้อม</p>
    <Link to="/platform#platformReceiverSettings" className="btn btn-sm" data-platform-receiver-jump>
      <i className="bi bi-bank" aria-hidden="true"/> ตั้งค่าบัญชีผู้รับ</Link>
    <div className="platform-collection-setup-note">
      <i className="bi bi-shield-exclamation" aria-hidden="true"/>
      <span>{snapshot?.bankCollectionReady?"ตั้งค่าบัญชีผู้รับและ PG Connect แล้ว · พร้อมให้เลือกเปิดระบบจับคู่ LINE":
       "ต้องตั้งค่าบัญชีผู้รับและจับคู่ PG Connect ให้สำเร็จก่อนเปิดรับเงินผ่าน LINE"}</span>
    </div>
    <PlatformCompanionPairing onDevicesChange={setPairingCount} onNoticesChange={setNoticeCount} />
   </div>:<div className="platform-collection-setup" data-collection-stripe-setup>
    <strong><i className="bi bi-credit-card" aria-hidden="true"/> Stripe สำหรับระบบกลาง</strong>
    <p>ระบบใช้ Stripe Checkout กับคำขอเติมเครดิตที่พร้อมใช้งาน โดยแยก Webhook สำหรับยืนยันการชำระเงิน ส่วน Invoice จะเปิดรับชำระเมื่อระบบพร้อม</p>
    <Link className="btn btn-sm" to="/platform#platformStripeSettings"><i className="bi bi-gear" aria-hidden="true"/> ตรวจการเชื่อมต่อ Stripe</Link>
   </div>}
   <div className="platform-collection-progress" aria-label="ขั้นตอนตั้งค่าช่องทางรับเงิน" data-platform-collection-progress>
    <strong><i className="bi bi-list-check" aria-hidden="true"/> ขั้นตอนเปิดใช้งาน</strong>
    {(choice==="bank_transfer"?[
     {label:"ตั้งค่าบัญชีผู้รับเงินกลาง",done:receiverChecked&&receiverReady,
      action:<Link to="/platform#platformReceiverSettings">ไปตั้งค่าบัญชี</Link>},
     {label:"จับคู่ PG Connect กับโทรศัพท์",done:pairingCount>0&&snapshot?.bankCollectionReady===true,
      action:<button type="button" onClick={()=>document.getElementById("platformCompanionPairingSection")?.scrollIntoView({behavior:"smooth",block:"start"})}>ไปจับคู่อุปกรณ์</button>},
     {label:"บันทึกช่องทาง QR พร้อมเพย์ / โอนเงิน",done:snapshot?.configured&&snapshot.selectedMethod==="bank_transfer"},
     {label:"ตรวจรายการ LINE และยอดกับคำขอจริง",done:noticeCount>0},
    ]:[
     {label:"ตั้งค่าคีย์และ Webhook Stripe Live",done:stripeReady,
      action:<Link to="/platform#platformStripeSettings">ตรวจการเชื่อมต่อ</Link>},
     {label:"บันทึกช่องทาง Stripe",done:snapshot?.configured&&snapshot.selectedMethod==="stripe"},
     {label:"ทดสอบรับผลยืนยันการชำระ",done:false},
    ]).map((step,index)=><div className="platform-collection-progress-step" key={index}>
      <i className={step.done?"bi bi-check-circle-fill":"bi bi-circle"} aria-hidden="true"/>
      <span>{step.label}</span>
      {step.action&&!step.done?step.action:null}
     </div>)}
    {savedMethod===choice&&snapshot?.configured&&snapshot.selectedMethod===choice
     ?<div className="platform-collection-next" role="status">
       <i className="bi bi-check-circle" aria-hidden="true"/> บันทึกช่องทางรับเงินแล้ว
       ร้านค้าจะเห็นช่องทางนี้เมื่อระบบรับชำระพร้อมใช้งาน กรุณาทดสอบรายการจริงก่อนเปิดใช้งานเต็มรูปแบบ
      </div>:null}
   </div>
   <div className="platform-collection-actions">
    <button type="button" className="btn" onClick={()=>void reload()} disabled={busy}>
      <i className="bi bi-arrow-clockwise" aria-hidden="true"/> รีเฟรช</button>
    <button type="button" className="btn btn-primary" onClick={()=>void save()}
     disabled={busy||uncertain||!snapshot?.storageReady||snapshot?.selectedMethod===choice||
      (choice==="bank_transfer"&&snapshot?.bankCollectionReady!==true)}>
     <i className="bi bi-floppy" aria-hidden="true"/>{busy?"กำลังบันทึก…":"บันทึกช่องทางรับเงิน"}</button>
   </div>
  </>}
 </section>;
}
