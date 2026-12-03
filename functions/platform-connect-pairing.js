"use strict";
// Central & merchant Android PG Connect pairing and structured incoming
// notification observation (unverified; never settles money or orders).
const {onCall,onRequest,HttpsError}=require("./managed-email-callable");
const {getFirestore,FieldValue}=require("firebase-admin/firestore");
const {randomBytes,randomUUID,createHash}=require("node:crypto");
const companionPolicy=require("./payment-companion-policy");
const receiverPolicy=require("./platform-connect-receiver-policy");
const deliveryAdmission=require("./pg-connect-delivery-admission");
const rawNotice=require("./pg-connect-raw-notice");
const lineMatch=require("./platform-line-match-policy");
const {readCentralReceiver}=require("./platform-receiver-schema");
const options={region:"asia-southeast1",timeoutSeconds:20,memory:"256MiB",cpu:"gcf_gen1",maxInstances:2};
const flags=Object.freeze({mode:"notification_uat",notificationEnabled:true,paymentRoutingEnabled:false,paymentVerified:false});
const validId=/^[a-f0-9-]{36}$/;
const validKey=/^[a-f0-9]{64}$/;
const validPkg=/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const blockedOtherPkg=/^(jp\.naver\.line\.android|org\.telegram\.|com\.whatsapp|com\.android\.|com\.google\.android\.apps\.messaging|com\.lukkaja\.companion)/;
const digest=s=>createHash("sha256").update(s).digest("hex");
const root=db=>db.collection("platformPrivateSettings").doc("connectPairingUatV1");
const err=(code,message)=>new HttpsError(code,message);
const snapshot=(tx,ref)=>tx?tx.get(ref):ref.get();
const scopeFlags=scope=>({scope,...flags});

function parseIso(value,now){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return null;
 const [y,m,d]=value.slice(0,10).split("-").map(Number);
 const cal=new Date(Date.UTC(y,m-1,d));
 if(cal.getUTCFullYear()!==y||cal.getUTCMonth()!==m-1||cal.getUTCDate()!==d||Number(value.slice(11,13))>23||Number(value.slice(14,16))>59||Number(value.slice(17,19))>59)return null;
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||ms>now+600000||ms<now-2*365*86400000)return null;
 return ms;
}

function parseConnectNotice(input,now=Date.now()){
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("INVALID_NOTIFICATION_EVENT");
 if(input.kind==="raw_notification")throw Error("COMPANION_RAW_NOT_SUPPORTED");
 const allowed=["appPackage","eventId","source","amount","receiverSuffix","bankDisplayTime","timeBasis","deviceObservedAt"];
 if(Object.keys(input).some(k=>!allowed.includes(k))||Object.values(input).some(v=>typeof v!=="string"))throw Error("INVALID_NOTIFICATION_EVENT");
 if(!companionPolicy.HEX.test(input.eventId||"")||!Object.hasOwn(companionPolicy.sources,input.source||"")||
    !/^X-[0-9]{4}$/.test(input.receiverSuffix||"")||!/^\d{1,9}\.\d{2}$/.test(input.amount||""))
  throw Error("INVALID_NOTIFICATION_EVENT");
 const pkg=input.appPackage||"";
 if(input.source.startsWith("line_")&&pkg!=="jp.naver.line.android")throw Error("INVALID_NOTIFICATION_EVENT");
 if(input.source==="bank_other_installed"&&(!validPkg.test(pkg)||pkg.length>150||blockedOtherPkg.test(pkg)))throw Error("INVALID_NOTIFICATION_EVENT");
 if(pkg&&(!validPkg.test(pkg)||pkg.length>150))throw Error("INVALID_NOTIFICATION_EVENT");
 const [major,minor]=input.amount.split(".").map(Number),amountSatang=major*100+minor;
 if(major>100000000||amountSatang<=0)throw Error("INVALID_NOTIFICATION_EVENT");
 const observedMs=parseIso(input.deviceObservedAt,now);
 if(!Number.isFinite(observedMs))throw Error("INVALID_NOTIFICATION_EVENT");
 let bankMs=observedMs,timeBasis="bank_display_time";
 if(input.timeBasis!==undefined){
  if(input.timeBasis!=="device_observed_only"||input.bankDisplayTime!==undefined)throw Error("INVALID_NOTIFICATION_EVENT");
  timeBasis="device_observed_only";
 }else{
  bankMs=parseIso(input.bankDisplayTime,now);
  if(!Number.isFinite(bankMs)||observedMs<bankMs-600000||observedMs>bankMs+86400000)throw Error("INVALID_NOTIFICATION_EVENT");
 }
 return {eventId:input.eventId,source:input.source,appPackage:pkg,amountSatang,receiverSuffix:input.receiverSuffix,bankMs,observedMs,timeBasis};
}

function noticeView(row){
 return {
  id:row.id,deviceId:row.deviceId,deviceLabel:row.deviceLabel,source:row.source,
  amountSatang:row.amountSatang,receiverSuffix:row.receiverSuffix,
  timeBasis:row.timeBasis==="device_observed_only"?"device_observed_only":"bank_display_time",
  bankAt:new Date(row.bankMs).toISOString(),observedAt:new Date(row.observedMs).toISOString(),
  deviceObservedUTC:new Date(row.observedMs).toISOString(),
  receivedAt:new Date(row.receivedMs).toISOString(),
  autoApproved:row.autoApproved===true||row.verificationStatus==="matched_topup",
  matchedTargetKind:row.matchedTargetKind||(row.matchedTarget?"lalamove_wallet_topup":null),
  matchedReference:row.matchedReference||row.matchedTarget||null,
  verificationStatus:"unverified",paymentVerified:false,
 };
}
async function admin(db,request,tx){
 if(!request.auth?.uid)throw err("unauthenticated","Authentication required");
 const scope=request.data?.scope??"platform";
 if(!["platform","tenant"].includes(scope)||Object.hasOwn(request.data||{},"tenantId"))throw err("invalid-argument","Invalid scope");
 const user=(await snapshot(tx,db.collection("users").doc(request.auth.uid))).data();
 if(user?.active!==true||(user.emailVerificationRequired===true&&request.auth.token?.email_verified!==true))throw err("permission-denied","Active verified user required");
 if(scope==="platform"){
  if(user.role!=="super_admin")throw err("permission-denied","Superadmin required");
  return {scope,ref:root(db),tenantId:null};
 }
 if(!["owner","admin"].includes(user.role)||typeof user.tenantId!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(user.tenantId))throw err("permission-denied","Merchant administrator required");
 const tenant=(await snapshot(tx,db.collection("tenants").doc(user.tenantId))).data();
 if(tenant?.active!==true)throw err("permission-denied","Active tenant required");
 return {scope,ref:root(db).collection("tenantPairings").doc(user.tenantId),tenantId:user.tenantId};
}
function state(row,now){return row?.enabled===true&&Number.isSafeInteger(row.expiresMs)&&row.expiresMs>now;}
function view(row,now){return {id:row.id,label:row.label,enabled:state(row,now),connected:state(row,now)&&Number.isSafeInteger(row.connectedMs),expiresAt:new Date(row.expiresMs).toISOString(),keyDeleted:row.keyDeleted===true,lastTestMessage:row.lastTestMessage==="hello world"?"hello world":null,lastTestAt:Number.isSafeInteger(row.lastTestMs)?new Date(row.lastTestMs).toISOString():null,lastSeenAt:Number.isSafeInteger(row.lastSeenMs)?new Date(row.lastSeenMs).toISOString():null};}
function activeRows(rows,now){return (Array.isArray(rows)?rows:[]).filter(r=>state(r,now));}
function receiverRef(db,scope,tenantId){
 return scope==="platform"?db.collection("platformPrivateSettings").doc("receiptReceiver"):db.collection("tenants").doc(tenantId).collection("settings").doc("store");
}
async function receiverState(db,context,meta,tx){
 const current=receiverPolicy.receiver(await snapshot(tx,receiverRef(db,context.scope,context.tenantId)),context.scope);
 return {current,public:receiverPolicy.view(current,meta.receiverBinding)};
}

exports.getPlatformConnectPairing=onCall(options,async request=>{
 const db=getFirestore();const context=await admin(db,request),{scope,ref}=context;
 const [metaSnap,noticesSnap]=await Promise.all([
  ref.get(),
  ref.collection("notices").orderBy("receivedMs","desc").limit(20).get(),
 ]);
 const meta=metaSnap.data()||{},now=Date.now();
 const receiver=await receiverState(db,context,meta);
 const notices=noticesSnap.docs.map(d=>noticeView({...d.data(),id:d.id}));
 return {ok:true,...scopeFlags(scope),autoKitchenAvailable:scope==="tenant"&&deliveryAdmission.enabled(context.tenantId),devices:activeRows(meta.devices,now).map(r=>view(r,now)),maxDevices:3,receiver:receiver.public,notices};
});
exports.createPlatformConnectPairing=onCall(options,async request=>{
 const db=getFirestore(),label=typeof request.data?.label==="string"?request.data.label.trim():"";
 if(!/^[\p{L}\p{M}\p{N} ._-]{1,100}$/u.test(label))throw err("invalid-argument","Invalid device name");
 const token=randomBytes(32).toString("hex"),hash=digest(token),id=randomUUID(),now=Date.now(),expiresMs=now+24*60*60*1000;
 const scope=await db.runTransaction(async tx=>{
  const {scope,ref,tenantId}=await admin(db,request,tx);
  const prior=(await tx.get(ref)).data()?.devices||[];
  const rows=activeRows(prior,now);
  if(rows.length>=3)throw err("resource-exhausted","Maximum three UAT devices");
  const row={id,label,enabled:true,expiresMs,issuedMs:now,keyHash:hash,connectedMs:null};
  for(const expired of prior.filter(r=>!state(r,now)))if(validKey.test(expired.keyHash||""))tx.delete(root(db).collection("keys").doc(expired.keyHash));
  tx.create(root(db).collection("keys").doc(hash),{deviceId:id,expiresMs,scope,tenantId});
  tx.set(ref,{devices:[...rows,row]},{merge:true});
  return scope;
 });
 return {ok:true,...scopeFlags(scope),deviceId:id,pairingToken:token,showOnce:true,expiresAt:new Date(expiresMs).toISOString()};
});
exports.revokePlatformConnectPairing=onCall(options,async request=>{
 const db=getFirestore(),id=request.data?.deviceId;
 if(typeof id!=="string"||!validId.test(id))throw err("invalid-argument","Invalid device");
 const scope=await db.runTransaction(async tx=>{
  const {scope,ref}=await admin(db,request,tx);
  const rows=(await tx.get(ref)).data()?.devices||[],row=rows.find(r=>r.id===id);
  if(!row)throw err("not-found","Device not found");
  if(validKey.test(row.keyHash||""))tx.delete(root(db).collection("keys").doc(row.keyHash));
  tx.set(ref,{devices:rows.filter(r=>r.id!==id)},{merge:true});
  return scope;
 });
 return {ok:true,...scopeFlags(scope),revoked:true,keyDeleted:true,deviceId:id};
});
async function deviceOperation(req,res,revoke,test=false){
 res.set("Cache-Control","no-store");
 if(req.method!==((revoke||test)?"POST":"GET"))return res.status(405).json({error:"METHOD_NOT_ALLOWED"});
 // Test events contain no notification content or financial information.
 const testId=test?req.body?.testId:null;
 const hello=test&&req.body?.message==="hello world";
 // Only the literal synthetic probe, not arbitrary text or external app data.
 if(test&&(!req.body||typeof testId!=="string"||!validId.test(testId)||
    !(Object.keys(req.body).length===1&&!Object.hasOwn(req.body,"message")||
      Object.keys(req.body).length===2&&hello&&Object.hasOwn(req.body,"message")&&Object.hasOwn(req.body,"testId"))))
  return res.status(422).json({error:"INVALID_TEST_EVENT"});
 const token=String(req.get("authorization")||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 if(!token)return res.status(401).json({error:"NOT_PAIRED"});
 try{
  const db=getFirestore(),hash=digest(token),keyRef=root(db).collection("keys").doc(hash),now=Date.now();
  const result=await db.runTransaction(async tx=>{
   const key=await tx.get(keyRef),binding=key.data();
   if(!binding)return null;
   const scope=binding.scope??"platform";
   if(!["platform","tenant"].includes(scope))return null;
   let ref=root(db);
   if(scope==="tenant"){
    if(typeof binding.tenantId!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(binding.tenantId))return null;
    const tenant=await tx.get(db.collection("tenants").doc(binding.tenantId));
    if(tenant.data()?.active!==true&&!revoke)return null;
    ref=ref.collection("tenantPairings").doc(binding.tenantId);
   }
   const meta=await tx.get(ref);
   const rows=meta.data()?.devices||[],row=rows.find(r=>r.id===key.data()?.deviceId);
   if(!key.exists||!state(row,now)||row.keyHash!==hash||key.data()?.expiresMs!==row.expiresMs)return null;
   if(test){
    if(!row.connectedMs)return {notConnected:true};
    if(row.lastTestId===testId){
     if(hello!==(row.lastTestMessage==="hello world"))return {testConflict:true};
     return {testReceived:true,duplicate:true,scope,deviceId:row.id,...(hello?{testMessage:"hello world"}:{})};
    }
    if(Number(row.lastTestMs||0)>now-10000)return {rateLimited:true};
    tx.set(ref,{devices:rows.map(r=>r.id===row.id?{...r,lastTestId:testId,lastTestMs:now,lastTestMessage:hello?"hello world":null}:r)},{merge:true});
    return {testReceived:true,duplicate:false,scope,deviceId:row.id,...(hello?{testMessage:"hello world"}:{})};
   }
   if(revoke){tx.delete(keyRef);tx.set(ref,{devices:rows.filter(r=>r.id!==row.id)},{merge:true});return {revoked:true,scope};}
   if(!row.connectedMs||!Number.isSafeInteger(row.lastSeenMs)||now-row.lastSeenMs>=60000)tx.set(ref,{devices:rows.map(r=>r.id===row.id?{...r,connectedMs:r.connectedMs||now,lastSeenMs:now}:r)},{merge:true});
   return {connected:true,scope,deviceId:row.id,tenantId:scope==="tenant"?binding.tenantId:null,expiresAt:new Date(row.expiresMs).toISOString()};
  });
  if(!result)return res.status(401).json({error:"NOT_PAIRED"});
  if(result.notConnected)return res.status(409).json({error:"NOT_CONNECTED"});
  if(result.testConflict)return res.status(409).json({error:"TEST_ID_CONFLICT"});
  if(result.rateLimited)return res.status(429).json({error:"TEST_RATE_LIMIT"});
  return res.status(200).json({ok:true,...flags,...result});
 }catch{return res.status(503).json({error:"CONNECTION_UNAVAILABLE"});}
}
exports.platformConnectDeviceStatus=onRequest(options,(req,res)=>deviceOperation(req,res,false));
exports.platformConnectDeviceUnpair=onRequest(options,(req,res)=>deviceOperation(req,res,true));

exports.platformConnectDeviceTest=onRequest(options,(req,res)=>deviceOperation(req,res,false,true));

exports.platformConnectDeviceNotifications=onRequest(options,async(req,res)=>{
 res.set("Cache-Control","no-store");
 if(req.method!=="POST")return res.status(405).json({error:"METHOD_NOT_ALLOWED"});
 const contentType=String(req.get("content-type")||"");
 if(!/^application\/json(?:;|$)/i.test(contentType))return res.status(415).json({error:"JSON_REQUIRED"});
 if(Buffer.isBuffer(req.rawBody)&&req.rawBody.length>18000)return res.status(415).json({error:"PAYLOAD_TOO_LARGE"});
 const token=String(req.get("authorization")||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 if(!token)return res.status(401).json({error:"NOT_PAIRED"});
 let parsed;
 try{
  parsed=Buffer.isBuffer(req.rawBody)?JSON.parse(req.rawBody.toString("utf8")):req.body;
 }catch{return res.status(422).json({error:"INVALID_NOTIFICATION_EVENT"});}
 let item;
 const now=Date.now();
 try{
  item=parsed?.kind==="raw_notification"?rawNotice.parse(parsed,now):parseConnectNotice(parsed,now);
 }catch(e){
  return res.status(422).json({error:e.message==="COMPANION_RAW_NOT_SUPPORTED"?"COMPANION_RAW_NOT_SUPPORTED":"INVALID_NOTIFICATION_EVENT"});
 }
 try{
  const db=getFirestore(),hash=digest(token),keyRef=root(db).collection("keys").doc(hash);
  const result=await db.runTransaction(async tx=>{
   const key=await tx.get(keyRef),binding=key.data();
   if(!key.exists||!binding)return {unpaired:true};
   const scope=binding.scope??"platform";
   if(!["platform","tenant"].includes(scope))return {unpaired:true};
   let ref=root(db);
   if(scope==="tenant"){
    if(typeof binding.tenantId!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(binding.tenantId))return {unpaired:true};
    const tenant=await tx.get(db.collection("tenants").doc(binding.tenantId));
    if(tenant.data()?.active!==true)return {unpaired:true};
    ref=ref.collection("tenantPairings").doc(binding.tenantId);
   }
   const metaSnap=await tx.get(ref),meta=metaSnap.data()||{};
   const rows=meta.devices||[],row=rows.find(r=>r.id===binding.deviceId);
   if(!state(row,now)||row.keyHash!==hash||binding.expiresMs!==row.expiresMs)return {unpaired:true};
   if(parsed.kind==="raw_notification"){
    // Only the existing explicitly scoped test merchant and confirmed receiving bank.
    // No platform/raw matching, no storage of raw text in the structured notice feed.
    if(scope!=="tenant"||!deliveryAdmission.enabled(binding.tenantId))return {rawDisabled:true};
    const current=receiverPolicy.receiver(await tx.get(receiverRef(db,scope,binding.tenantId)),scope);
    if(!receiverPolicy.view(current,meta.receiverBinding).confirmed||companionPolicy.sources[item.source]!==current.bankCode)return {rawDisabled:true};
    const id=rawNotice.idFor(binding.tenantId,row.id,item),rawRef=ref.collection("rawNotices").doc(id);
    const prior=await tx.get(rawRef);
    if(prior.exists)return {stored:false,duplicate:true,scope,deviceId:row.id,tenantId:binding.tenantId,noticeId:id};
    tx.create(rawRef,{...item,tenantId:binding.tenantId,receivedMs:now,createdAt:FieldValue.serverTimestamp()});
    return {stored:true,duplicate:false,scope,deviceId:row.id,tenantId:binding.tenantId,noticeId:id};
   }
   const noticeId=digest(row.id+":"+item.eventId),noticeRef=ref.collection("notices").doc(noticeId);
   const prior=await tx.get(noticeRef);
   if(prior.exists){
    const old=prior.data()||{};
    if(["eventId","amountSatang","source","receiverSuffix","bankMs","observedMs","timeBasis"].some(k=>old[k]!==item[k]))return {conflict:true};
    return {stored:false,duplicate:true,scope,deviceId:row.id,tenantId:scope==="tenant"?binding.tenantId:null,noticeId};
   }
   const receiverRevision=meta.receiverBinding?.confirmed===true&&typeof meta.receiverBinding.revision==="string"?meta.receiverBinding.revision:null;
   let matchedTopup=false, matchedTarget=null;
   if(scope==="platform"){
    const [receiverSnap,collectionSnap]=await Promise.all([
      tx.get(receiverRef(db,scope,null)),tx.get(db.collection("platformPrivateSettings").doc("paymentCollection"))
    ]);
    const current=receiverPolicy.receiver(receiverSnap,scope);
    const witness=lineMatch.witness(item,current,receiverPolicy.view(current,meta.receiverBinding).confirmed,now);
    if(witness){
     // Same minute/source/account/amount is a conservative global witness
     // across paired devices. A collision requires review, never double credit.
     const witnessRef=ref.collection("noticeFingerprintsV1").doc(witness.fingerprint);
     const holdRef=db.collection("platformPromptPayWalletAmountHoldsV1").doc("THB-"+item.amountSatang);
     const [previous,holdSnap]=await Promise.all([tx.get(witnessRef),tx.get(holdRef)]);
     const hold=holdSnap.data();
     if(!previous.exists){
      let decision=null,targetReqRef,walletRef,topupRef,ledgerRef;
      if(hold?.status==="reserved"&&(!hold.purpose||hold.purpose==="wallet_topup")&&/^[A-Za-z0-9_-]{1,128}$/.test(hold.tenantId||"")&&/^[a-f0-9-]{36}$/.test(hold.referenceId||"")){
       const target=db.collection("tenants").doc(hold.tenantId);
       targetReqRef=target.collection("platformPromptPayWalletRequestsV1").doc(hold.referenceId);
       walletRef=target.collection("settings").doc("lalamoveWallet");
       topupRef=target.collection("lalamoveWalletTopups").doc(hold.referenceId);
       ledgerRef=target.collection("lalamoveWalletTransactions").doc("pg-connect-"+hold.referenceId);
       const [request,tenant,settings,wallet,active,topup,ledger]=await tx.getAll(targetReqRef,target,target.collection("settings").doc("lalamove"),walletRef,
        target.collection("platformPromptPayWalletStateV1").doc("active"),topupRef,ledgerRef);
       if(!topup.exists&&!ledger.exists)decision=lineMatch.walletCandidate({witness,request:request.data(),hold,receiver:readCentralReceiver(receiverSnap.data()),
        collection:collectionSnap.data(),activeRef:active.data()?.referenceId,tenant:tenant.data(),settings:settings.data(),wallet:wallet.data(),now});
      }
      tx.create(witnessRef,{noticeId,receiverRevision:witness.receiverRevision,trustLevel:witness.trustLevel,createdAt:FieldValue.serverTimestamp(),matched:Boolean(decision)});
      if(decision){
       matchedTopup=true;matchedTarget=hold.referenceId;
       const stamp=FieldValue.serverTimestamp();
       tx.update(targetReqRef,{status:"approved",approvedAtMs:now,matchedNoticeId:noticeId,noticeSource:item.source,
        postedToRealWallet:true,walletTransactionId:ledgerRef.id,trustLevel:witness.trustLevel});
       tx.update(holdRef,{status:"approved"});
       tx.update(walletRef,{balance:decision.balanceAfter,updatedAt:stamp});
       tx.create(topupRef,{tenantId:hold.tenantId,amount:decision.amount,currency:"THB",paymentChannel:"bank_transfer",status:"approved",
        verificationProvider:"pg_connect_notice",verificationStatus:"matched_topup",paymentVerified:false,trustLevel:witness.trustLevel,
        walletTransactionId:ledgerRef.id,createdAt:stamp,reviewedAt:stamp,updatedAt:stamp});
       tx.create(ledgerRef,{type:"topup",direction:"credit",amount:decision.amount,balanceBefore:decision.balanceBefore,balanceAfter:decision.balanceAfter,
        currency:"THB",reference:"TOPUP:"+hold.referenceId,source:"pg_connect_notice",trustLevel:witness.trustLevel,paymentVerified:false,
        note:"PG Connect LINE notice matched; bank authentication not claimed",metadata:{topupId:hold.referenceId,noticeId,source:item.source},createdAt:stamp});
      }
     }
    }
   }
   const admitted=scope==="tenant"?await deliveryAdmission.prepare(tx,db,{tenantId:binding.tenantId,ref,meta,notice:{...item,id:noticeId,receiverRevision,receivedMs:now},now}):null;
   if(admitted)admitted.commit();
   tx.create(noticeRef,{
    ...item,id:noticeId,scope,tenantId:scope==="tenant"?binding.tenantId:null,
    deviceId:row.id,deviceLabel:row.label,receivedMs:now,
    receiverRevision,
    verificationStatus:matchedTopup?"matched_topup":"unverified",
    paymentVerified:false,
    autoApproved:matchedTopup,
    ...(matchedTarget?{matchedTarget,matchedTargetKind:"lalamove_wallet_topup",matchedReference:matchedTarget}:{}),
    ...(admitted?{matchedTargetKind:admitted.kind==="quick_order"?"quick_order":"delivery_order",matchedReference:admitted.billNo,kitchenAdmitted:admitted.kind!=="quick_order"}:{}),
   });
   tx.set(ref,{devices:rows.map(r=>r.id===row.id?{...r,connectedMs:r.connectedMs||now,lastSeenMs:now}:r)},{merge:true});
   return {stored:true,duplicate:false,scope,deviceId:row.id,tenantId:scope==="tenant"?binding.tenantId:null,noticeId,matchedTopup,kitchenAdmitted:!!admitted&&admitted.kind!=="quick_order"};
  });
  if(result.unpaired)return res.status(401).json({error:"NOT_PAIRED"});
  if(result.rawDisabled)return res.status(422).json({error:"COMPANION_RAW_NOT_SUPPORTED"});
  if(result.conflict)return res.status(409).json({error:"NOTICE_EVENT_CONFLICT"});
  return res.status(200).json({ok:true,...flags,...result});
 }catch(err){console.error("platformConnectDeviceNotifications error:",err);return res.status(503).json({error:"NOTICE_STORE_UNAVAILABLE"});}
});

exports.confirmPlatformConnectReceiver=onCall(options,async request=>{
 const data=request.data||{};
 if(Object.keys(data).some(k=>!["scope","confirmed","version"].includes(k))||typeof data.confirmed!=="boolean"||
    (data.confirmed&&(typeof data.version!=="string"||!/^\d+\.\d+$/.test(data.version))))throw err("invalid-argument","Invalid receiver confirmation");
 const db=getFirestore();
 return db.runTransaction(async tx=>{
  const context=await admin(db,request,tx),{ref,scope}=context;
  const meta=(await tx.get(ref)).data()||{};
  const {current}=await receiverState(db,context,meta,tx);
  if(data.confirmed&&(!current.ready||data.version!==current.version))throw err("failed-precondition","Receiver changed; refresh and confirm again");
  const link=data.confirmed?{confirmed:true,revision:current.revision,confirmedMs:Date.now(),confirmedBy:request.auth.uid}:{confirmed:false};
  tx.set(ref,{receiverBinding:link},{mergeFields:["receiverBinding"]});
  return {ok:true,...scopeFlags(scope),receiver:receiverPolicy.view(current,link)};
 });
});
