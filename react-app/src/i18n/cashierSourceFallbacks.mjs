/**
 * Only missing SOURCE cashier labels. Keep the existing source dictionary
 * authoritative and do not modify the pinned JSX or visual hierarchy.
 */
export const cashierSourceFallbacks={
 th:{
  // SOURCE cashier print tab opens a separate synchronous loading document.
  // These keys must resolve BEFORE its navigation to /cashier/receipt; missing
  // translations show raw "cashier.loading.*" strings for several seconds.
  "cashier.loading.payment_review":"กำลังตรวจสอบการรับชำระเงิน",
  "cashier.loading.payment_review_help":"ระบบกำลังยืนยันการชำระเงิน กรุณารอสักครู่…",
  "cashier.loading.receipt_preparing":"ระบบกำลังเปิดหน้าพิมพ์ใบเสร็จ",
  "cashier.loading.receipt_preparing_help":"กรุณารอสักครู่…",
  "cashier.lalamove.confirmation_unknown":"ส่งคำขอเรียกรถแล้ว แต่ยังยืนยันผลไม่ได้ กรุณาตรวจสอบสถานะกับ Lalamove ก่อนกดเรียกรถซ้ำ",
  "cashier.lalamove.cancel_confirmation_unknown":"ยังยืนยันผลยกเลิก Lalamove ไม่ได้ กรุณาตรวจสอบกับผู้ให้บริการก่อนกดยกเลิกซ้ำ",
  "cashier.bill_preview.view":"ดูบิล",
  "cashier.bill_preview.title":"รายละเอียดบิล",
  "cashier.bill_preview.order_code":"เลขคิว",
  "cashier.bill_preview.subtotal":"ค่าอาหาร",
  "cashier.bill_preview.delivery_fee":"ค่าจัดส่ง",
  "cashier.bill_preview.net_total":"ยอดสุทธิ",
  "cashier.bill_preview.slip":"หลักฐานการชำระเงิน",
  "cashier.bill_preview.close":"ปิด",
  "cashier.cancel_order.review_required":"ออร์เดอร์นี้รอตรวจสอบสลิป ต้องตรวจยอดโอนจริงและดำเนินการคืนเงินหากจำเป็นก่อนยกเลิก",
  "cashier.cancel_order.review_confirm_warning":"ระบบจะเก็บประวัติการชำระเดิมไว้ ไม่นำบิลยกเลิกไปคิดยอดขาย และไม่มีการบันทึกการคืนเงินในระบบ",
  "cashier.cancel_order.review_recorded":"ยกเลิกบิลแล้ว ไม่นำยอดไปคิดยอดขาย และไม่มีการบันทึกคืนเงินในระบบ",
  "cashier.cancel_order.paid":"ออร์เดอร์นี้ชำระเงินแล้ว ต้องดำเนินการผ่านขั้นตอนคืนเงิน ไม่สามารถยกเลิกโดยลบยอดชำระ",
  "cashier.cancel_order.dispatched":"มีงาน Lalamove แล้ว ต้องตรวจสอบสถานะและยกเลิกกับผู้ให้บริการก่อน",
  "cashier.cancel_order.in_progress":"ครัวเริ่มดำเนินการแล้ว ต้องตรวจสอบกับผู้ดูแลก่อนยกเลิก",
  "cashier.cancel_order.session_required":"ไม่สามารถยกเลิกได้เนื่องจากสถานะโต๊ะหรือเซสชันไม่ตรง กรุณาตรวจสอบสถานะโต๊ะล่าสุด",
  "cashier.cancel_order.not_eligible":"ออร์เดอร์นี้ยังไม่อยู่ในเงื่อนไขที่ยกเลิกได้อย่างปลอดภัย",
  "cashier.cancel_order.failed":"ยกเลิกออร์เดอร์ไม่สำเร็จ กรุณารีเฟรชแล้วตรวจสอบสถานะล่าสุด"
 },
 en:{
  "cashier.loading.payment_review":"Verifying payment",
  "cashier.loading.payment_review_help":"Please wait while your payment is confirmed.",
  "cashier.loading.receipt_preparing":"Preparing your receipt for printing",
  "cashier.loading.receipt_preparing_help":"Please wait a moment…",
  "cashier.lalamove.confirmation_unknown":"Dispatch request sent but its result could not be confirmed. Check Lalamove status before trying again.",
  "cashier.lalamove.cancel_confirmation_unknown":"The Lalamove cancellation result cannot yet be confirmed. Check with the provider before retrying.",
  "cashier.bill_preview.view":"View bill",
  "cashier.bill_preview.title":"Bill details",
  "cashier.bill_preview.order_code":"Queue number",
  "cashier.bill_preview.subtotal":"Food subtotal",
  "cashier.bill_preview.delivery_fee":"Delivery fee",
  "cashier.bill_preview.net_total":"Net total",
  "cashier.bill_preview.slip":"Payment slip",
  "cashier.bill_preview.close":"Close",
  "cashier.cancel_order.review_required":"A payment slip is awaiting review. Verify the bank transfer and arrange any required refund before cancellation.",
  "cashier.cancel_order.review_confirm_warning":"The original payment history is retained. The cancelled bill is excluded from sales and no refund transaction is recorded.",
  "cashier.cancel_order.review_recorded":"Bill cancelled and excluded from sales. The original payment is retained; no refund is recorded.",
  "cashier.cancel_order.paid":"Payment was already recorded. Use an audited refund procedure rather than removing the payment.",
  "cashier.cancel_order.dispatched":"A Lalamove dispatch exists. Check and cancel with the provider first.",
  "cashier.cancel_order.in_progress":"Kitchen work has started. Seek authorized review before cancellation.",
  "cashier.cancel_order.session_required":"The table session is not eligible for automatic closure. Refresh and verify its current state.",
  "cashier.cancel_order.not_eligible":"This order is not eligible for safe cancellation.",
  "cashier.cancel_order.failed":"Cancellation failed. Refresh and check the latest status."
 }
};
export const cashierSourceFallback=(locale,key)=>
 cashierSourceFallbacks[locale]?.[key]??cashierSourceFallbacks.th[key];
