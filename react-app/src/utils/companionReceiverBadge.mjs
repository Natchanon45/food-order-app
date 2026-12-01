// A receiver confirmation is independent of device pairing and payment verification.
export function companionReceiverBadge(receiver, readState="ready") {
 if(readState==="loading")return {label:"กำลังตรวจสอบ",tone:"neutral"};
 if(readState!=="ready"||!receiver)return {label:"ยังไม่ยืนยันข้อมูล",tone:"neutral"};
 if(receiver.requiresReconfirmation===true)return {label:"รอยืนยันใหม่",tone:"warning"};
 if(receiver.confirmed===true)return {label:"ยืนยันบัญชีแล้ว",tone:"ready"};
 return {label:"ยังไม่ยืนยันบัญชี",tone:"neutral"};
}
