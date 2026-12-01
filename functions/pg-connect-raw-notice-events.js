"use strict";
const {onDocumentCreated}=require("firebase-functions/v2/firestore");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const raw=require("./pg-connect-raw-notice");
const telegram=require("./tenant-telegram-events")._privateForTests;
const pg=require("./lk-shop-notifications")._privateForTests;
exports.notifyPgConnectRawNotice=onDocumentCreated({
 document:"platformPrivateSettings/connectPairingUatV1/tenantPairings/{tenantId}/rawNotices/{noticeId}",
 region:"asia-southeast1",memory:"256MiB",cpu:"gcf_gen1",maxInstances:2,retry:true,
},async event=>{
 const db=getFirestore(),{tenantId,noticeId}=event.params,n=event.data?.data();
 if(!n||n.tenantId!==tenantId)return;
 const tenant=(await db.collection("tenants").doc(tenantId).get()).data();
 if(tenant?.active!==true)return;
 const entry=await telegram.withStoreName(db,{tenantId},tenant);
 if(typeof n.notificationText!=="string")return;
 for(const part of raw.entries(tenantId,noticeId,n,entry.storeName)){
  await Promise.all([telegram.queue(db,part),pg.enqueue(db,part)]);
 }
 // Retain only a deduplication tombstone after the authorized inbox/outbox writes.
 await event.data.ref.update({notificationText:FieldValue.delete(),notificationTitle:FieldValue.delete(),fannedOutAt:FieldValue.serverTimestamp()});
});
