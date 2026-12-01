"use strict";
// Port of payment_companion_raw_telegram.go. Raw content is independent of
// matching and must never reach financial state or an unrelated tenant.
const {createHash}=require("node:crypto");
const bank=require("./payment-companion-policy");
const titles={line_kbank_live:["KBank LIVE","LINE KBank LIVE"],line_scb_connect:["SCB Connect"],line_krungsri_simple:["Krungsri Simple","LINE Krungsri Simple"],line_krungthai_connext:["Krungthai Connext"],line_gsb_now:["GSB NOW"],line_cimb_thai_connect:["CIMB THAI Connect"],line_baac_family:["BAAC Family","BAAC Connect"],line_linebk_alerts:["LINE BK Alerts","LINE BK"]};
const packages={bank_scb_easy:"com.scb.phone",bank_kplus:"com.kasikorn.retail.mbanking.wap",bank_ktb_next:"ktbcs.netbank",bank_bbl_mobile:"com.bbl.mobilebanking"};
const incoming=/รายการเงินเข้า|เงินเข้า|รับเงิน|ยอดเงินเข้า|ได้รับเงิน|รับโอน|โอนเข้า|received|credited|money received|incoming transfer/i;
const outgoing=/รายการเงินออก|เงินออก|โอนออก|จ่ายเงิน|ถอนเงิน|หักบัญชี|debited|withdrawal|outgoing transfer/i;
const otp=/\bOTP\b|one.time.password|verification code|รหัสยืนยัน|รหัสผ่าน|\bPIN\b/i;
const normalize=s=>s.trim().replace(/\s+/g," ");
const sha=s=>createHash("sha256").update(s).digest("hex");
function parse(input,now=Date.now()){
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).sort().join(",")!=="appPackage,deviceObservedAt,eventId,kind,notificationText,notificationTitle,source"||Object.values(input).some(v=>typeof v!=="string")||input.kind!=="raw_notification"||!bank.HEX.test(input.eventId))throw Error("COMPANION_RAW_NOTICE_INVALID");
 const {source,appPackage,notificationTitle,notificationText,deviceObservedAt}=input;
 const ms=Date.parse(deviceObservedAt);
 if(!Object.hasOwn(bank.sources,source)||!bank.sources[source]||!Number.isFinite(ms)||ms>now+60000||ms<now-86400000||
 !notificationTitle.trim()||Buffer.byteLength(notificationTitle)>250||Buffer.byteLength(notificationText)<3||Buffer.byteLength(notificationText)>12000)
 throw Error("COMPANION_RAW_NOTICE_INVALID");
 if(source.startsWith("line_")?(appPackage!=="jp.naver.line.android"||!titles[source]?.some(t=>t.toLowerCase()===normalize(notificationTitle).toLowerCase())):packages[source]!==appPackage)throw Error("COMPANION_RAW_NOTICE_INVALID");
 if(!(incoming.test(notificationText)||(incoming.test(notificationTitle)&&/[0-9][0-9,.]*/.test(notificationText)))||outgoing.test(notificationTitle+"\n"+notificationText)||otp.test(notificationTitle+"\n"+notificationText))throw Error("COMPANION_RAW_NOTICE_INVALID");
 return {source,appPackage,notificationTitle,notificationText,deviceObservedAt:new Date(ms).toISOString()};
}
function idFor(tenantId,deviceId,n){return sha([tenantId,deviceId,n.source,n.appPackage,normalize(n.notificationTitle),normalize(n.notificationText),n.deviceObservedAt].join("|"));}
function chunks(text,limit){const parts=[];let part="",bytes=0;for(let r of text){if(/[\x00-\x08\x0b-\x1f\x7f]/.test(r))r=" ";const n=Buffer.byteLength(r);if(bytes+n>limit&&part){parts.push(part);part="";bytes=0;}part+=r;bytes+=n;}if(part)parts.push(part);return parts;}
function entries(tenantId,id,n,storeName){
 const header="📨 ข้อความเงินเข้าตามต้นฉบับ (ยังไม่ใช่ยอดที่ได้รับยืนยันการจากธนาคาร)\nร้าน: "+storeName+"\nแหล่งแจ้งเตือน: "+n.source+"\nแพ็กเกจแอป: "+n.appPackage+"\nหัวข้อ: "+n.notificationTitle+"\nเวลาที่ Android รับ: "+n.deviceObservedAt+"\nข้อความ Notification ตามที่ Android ส่ง:\n";
 const parts=chunks(n.notificationText,Math.max(64,Math.min(1000,1500-Buffer.byteLength(header))));
 return parts.map((part,i)=>({tenantId,orderId:id,kind:"raw_bank_notice",phase:String(i+1),purposes:["admin_store","cashier_delivery"],body:header+(parts.length>1?"ส่วนที่ "+(i+1)+"/"+parts.length+"\n":"")+part}));
}
module.exports={parse,idFor,entries,chunks};
