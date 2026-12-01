import {useRef} from "react";
import {AppModal} from "@/components/AppModal";
import {QuickOrderPaymentPanel} from "@/components/QuickOrderPaymentPanel";
import {sweetConfirm} from "@/components/sweetDialog";

export function QuickOrderPaymentDialog({payment,error="",money,busy=false,onAction,onPrint}){
 const dialogRef=useRef(null);
 const terminal=payment?.terminalVerified===true;
 const paid=terminal&&payment.state==="paid";
 const stripe=payment?.method==="stripe_connect";
 const canCancel=Boolean(payment&&!terminal&&stripe&&payment.state==="checkout_open");
 const cancel=async()=>{
  if(busy||!canCancel)return;
  if(await sweetConfirm("ยกเลิก Checkout นี้ได้เฉพาะเมื่อ Stripe ยืนยันว่าไม่มีการชำระเงิน",{title:"ยกเลิกรายการชำระ",type:"warning",portalTarget:dialogRef.current}))await onAction("cancelStripe");
 };
 const closeUnpaid=async()=>{
  if(busy||!payment?.canCloseUnpaid)return;
  if(await sweetConfirm("ยืนยันว่าได้ตรวจสอบบัญชีร้านแล้ว ไม่พบเงินเข้าของบิลนี้ หากพบเงินเข้าห้ามปิดบิล",{title:"ปิดรายการที่หมดเวลาชำระ",type:"warning",portalTarget:dialogRef.current}))await onAction("closePromptPayUnpaid",{confirmation:"checked_actual_store_bank_account_no_receipt"});
 };
 const confirmBank=async()=>{
  if(busy||!payment||terminal||stripe||!payment.noticeObserved)return;
  if(await sweetConfirm("ยืนยันว่าได้ตรวจสอบยอดเงินเข้าบัญชีธนาคารร้านค้าจริงแล้ว "+money(payment.amount)+" บาท",{title:"ยืนยันรับเงิน",type:"warning",portalTarget:dialogRef.current}))await onAction("confirmBankReceipt",{confirmation:"checked_actual_store_bank_account",amountSatang:Math.round(payment.amount*100)});
 };
 return <AppModal open={Boolean(payment)} title="การชำระเงินหน้าร้าน"
   description={stripe?"Stripe PromptPay / บัตร (Sandbox)":"QR PromptPay"}
   id="quickElectronicPaymentDialog" className="quick-electronic-dialog" width={500} dialogRef={dialogRef}
   busy={busy} showCloseButton={canCancel} onClose={canCancel?cancel:undefined}
   footer={payment?<>{terminal?<>
     {paid&&<button className="btn" type="button" onClick={onPrint} disabled={busy}><i className="bi bi-printer app-icon" aria-hidden="true"/><span>พิมพ์ใบเสร็จ</span></button>}
     <button className="btn btn-primary" type="button" disabled={busy} onClick={()=>onAction("acknowledge")}><i className={paid?"bi bi-plus-circle app-icon":"bi bi-pencil-square app-icon"} aria-hidden="true"/><span>{paid?"บิลใหม่":"กลับไปแก้ไขรายการ"}</span></button>
   </>:<>
     {stripe&&<>
       {canCancel&&<button className="btn" type="button" disabled={busy} onClick={cancel}><i className="bi bi-x-circle app-icon" aria-hidden="true"/><span>ยกเลิกรายการชำระ</span></button>}
       <button className="btn btn-primary" type="button" disabled={busy} onClick={()=>onAction("verifyStripe")}><i className="bi bi-arrow-clockwise app-icon" aria-hidden="true"/><span>ตรวจสอบสถานะ</span></button>
     </>}
     {!stripe&&payment.canCloseUnpaid&&<button className="btn" type="button" disabled={busy} onClick={closeUnpaid}><i className="bi bi-x-circle app-icon" aria-hidden="true"/><span>ตรวจแล้วไม่พบเงินเข้า · ปิดบิล</span></button>}
     {!stripe&&payment.noticeObserved&&<button className="btn btn-primary" type="button" disabled={busy} onClick={confirmBank}><i className="bi bi-check-circle app-icon" aria-hidden="true"/><span>ยืนยันรับเงิน</span></button>}
   </>}</>:null}>
   {payment&&<QuickOrderPaymentPanel payment={payment} error={error} money={money}/>}
 </AppModal>;
}
