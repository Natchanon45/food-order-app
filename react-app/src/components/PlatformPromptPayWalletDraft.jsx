import {useEffect,useRef,useState} from "react";
import {httpsCallable} from "firebase/functions";
import {functions} from "@/firebase/client";
import {useAuth} from "@/auth/AuthProvider";
import "@/ui/bankalert-stripe-wallet.css";
const money=n=>(n/100).toLocaleString("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2});
const call=async input=>{
 const {data}=await httpsCallable(functions,"platformPromptPayWalletDraft")(input);
 if(data?.ok!==true||data.payable!==false)throw Error("DRAFT_UNCONFIRMED");
 const valid=r=>r&&/^[a-f0-9-]{36}$/.test(r.id||"")&&Number.isSafeInteger(r.amountSatang)&&r.amountSatang>=1000&&r.amountSatang<=99999999&&r.currency==="THB"&&["draft","canceled","slip_submitted"].includes(r.status)&&r.payable===false&&r.postedToRealWallet===false;
 if(input.action==="platform_list"){
  if(!Array.isArray(data.items)||data.items.length>50||!data.items.every(valid))throw Error("DRAFT_UNCONFIRMED");
 }else if(typeof data.eligible!=="boolean"||data.item!==null&&!valid(data.item))throw Error("DRAFT_UNCONFIRMED");
 return data;
};
export function PlatformPromptPayWalletDraft({platform=false,onUseSlip,slipReady=false}){
 const auth=useAuth();
 const actor=auth.status==="ready"&&auth.user&&auth.profile?auth.user.uid+":"+auth.profile.role+":"+String(auth.profile.tenantId||""):"";
 return actor?<DraftView key={actor+":"+platform} platform={platform} onUseSlip={onUseSlip} slipReady={slipReady}/>:null;
}
function DraftView({platform,onUseSlip,slipReady}){
 const [state,setState]=useState(null),[amount,setAmount]=useState("100"),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false),alive=useRef(true),attempt=useRef(null);
 const run=async input=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{
   const data=await call(input);
   if(!alive.current)return;
   if(input.action==="cancel")setState({...data,item:null});
   else setState(data);
   if(input.action==="create"||input.action==="cancel"||input.action==="read"&&data.item)attempt.current=null;
  }catch{if(alive.current)setError("ยังไม่สามารถยืนยันสถานะคำขอได้ กรุณาตรวจสอบอีกครั้ง");}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 };
 const reload=()=>run({action:platform?"platform_list":"read"});
 useEffect(()=>{alive.current=true;void reload();return()=>{alive.current=false;};},[]);
 const item=state?.item;
 const create=()=>{
  if(!state?.eligible||item||busy)return;
  if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount)||Number(amount)<10||Number(amount)>999999.99){setError("กรุณาระบุ 10.00 – 999,999.99 บาท");return;}
  attempt.current??={action:"create",referenceId:crypto.randomUUID(),amount};
  void run(attempt.current);
 };
 return <section className="admin-lalamove-wallet-topup bankalert-wallet-topup" aria-label={platform?"คำขอเติมเครดิตพร้อมเพย์ของร้านค้า":"คำขอเติมเครดิต Lalamove ผ่านพร้อมเพย์"} data-platform-promptpay-draft>
  <div className="bankalert-wallet-heading"><div className="bankalert-wallet-heading-left"><span className="bankalert-wallet-heading-icon"><i className="bi bi-qr-code" aria-hidden="true"/></span><div><strong>{platform?"คำขอเติมเครดิตผ่านพร้อมเพย์":"เติมเครดิต Lalamove ผ่านพร้อมเพย์"}</strong><small>บันทึกคำขอล่วงหน้า · ยังไม่เปิดรับชำระ</small></div></div><button type="button" className="btn btn-sm" onClick={reload} disabled={busy}>รีเฟรช</button></div>
  <div className="bankalert-wallet-state is-pending"><i className="bi bi-info-circle" aria-hidden="true"/><div><strong>ยังไม่เปิด QR รับเงินจริง</strong><small>ระบบรับข้อมูลยืนยันยอดยังไม่พร้อม กรุณาอย่าโอนเงินตามคำขอนี้</small></div></div>
  {error?<p role="alert">{error}</p>:null}
  {platform?<div>{state?.items?.length?state.items.map(r=><div className="bankalert-wallet-amount-summary" key={r.id}><div><strong>{r.tenantId}</strong><small style={{display:"block",overflowWrap:"anywhere"}}>{r.id} · {r.status==="draft"?"รอเปิดรับชำระ":r.status==="slip_submitted"?"ส่งสลิปแล้ว · ดูผลในประวัติเติมเครดิต":"ยกเลิก"}</small></div><strong>{money(r.amountSatang)} บาท</strong></div>):state?<p>ยังไม่มีคำขอ</p>:null}</div>:item?<div><div className="bankalert-wallet-amount-summary"><span>ยอดที่ขอเติม</span><strong>{money(item.amountSatang)} บาท</strong></div><p style={{overflowWrap:"anywhere"}}>เลขที่คำขอ: {item.id}</p>{slipReady&&onUseSlip?<button className="btn btn-sm" type="button" disabled={busy} onClick={()=>onUseSlip(item)}>ใช้เลขอ้างอิงนี้แนบสลิป</button>:null}<button className="btn btn-sm" type="button" disabled={busy} onClick={()=>void run({action:"cancel",referenceId:item.id})}>ยกเลิกคำขอ</button></div>:<div className="bankalert-wallet-form"><label>จำนวนเงินที่ต้องการเติม<input className="input" inputMode="decimal" aria-label="ยอดเติมเครดิตพร้อมเพย์ (บาท)" value={amount} disabled={busy||!state?.eligible||!!attempt.current} onChange={e=>setAmount(e.target.value)}/></label><button type="button" className="btn btn-primary" disabled={busy||!state?.eligible} onClick={create}>{attempt.current?"ตรวจสอบคำขอเดิม":"สร้างคำขอเติมเครดิต"}</button>{state&&!state.eligible?<small>ร้านค้าต้องได้รับอนุมัติให้ใช้บัญชี Lalamove ส่วนกลางก่อน</small>:null}</div>}
 </section>;
}
