"use strict";

const { onCall, HttpsError } = require("./managed-email-callable");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { randomBytes, createHash } = require("node:crypto");
const qr = require("./payment-companion-qr-policy");
const notification = require("./delivery-notification-intake");
const { proofBoundToOrder, proofValidForOrder } = require("./delivery-slip-policy");
const { allowManualReview } = require("./finance-manual-review-policy");
const { getDeliveryOpeningStatus } = require("./delivery-opening-hours");

const REGION = "asia-southeast1";
const {prepareRestaurantBillNumber}=require("./restaurant-bill-number");
// Preserve the fields legitimately produced by the current Delivery checkout,
// while never accepting client supplied status, order-type, or audit metadata.
const ALLOWED_FIELDS = new Set([
  "id", "orderType", "status", "paymentStatus", "tableCode", "recipientName", "recipientPhone", "deliveryAddress",
  "deliveryProvider", "deliveryZone", "deliveryZoneLabel", "deliveryBaseFee",
  "deliveryFee", "deliveryFeeDiscount", "deliveryPromotionDiscount", "discountAmount",
  "deliveryPromotionDiscountTier", "freeShippingApplied",
  "deliveryFeeMode", "freeGiftMenuIds", "freeGiftApplied", "freeGiftItems",
  "freeGiftMaxSelectableItems", "freeGiftValidFrom", "freeGiftValidUntil",
  "subtotalAmount", "totalAmount", "paymentMethod", "paymentSlipUrl",
  "paymentSlipPath", "slipCheckStatus", "paymentReviewRequired", "paymentQrMode", "note",
  "bankTransferReviewFlow", "paymentRecipientId",
  "items", "deliveryLatitude", "deliveryLongitude", "deliveryDistanceKm",
  "deliveryDistanceMeters", "deliveryDurationSeconds", "deliveryRouteProvider",
  "lalamoveQuotationId", "lalamoveQuotationExpiresAt", "lalamoveCurrency",
  "lalamoveAccountMode", "lalamoveAccountEnvironment", "lalamoveDispatchQuote",
  "lalamoveCodEnabled", "lalamoveCodAmount", "lalamoveDispatchFee",
  "lalamoveDispatchPriceDifference", "lalamoveDispatchRequiresApproval",
  "lalamoveDispatchQuotedAt",
]);

function validateSubmission(data) {
  const tenantId = typeof data?.tenantId === "string" ? data.tenantId.trim() : "";
  const order = data?.order;
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(tenantId)
    || !order || typeof order !== "object" || Array.isArray(order)) {
    throw new HttpsError("invalid-argument", "DELIVERY_ORDER_INVALID");
  }
  if (JSON.stringify(order).length > 50000) {
    throw new HttpsError("invalid-argument", "DELIVERY_ORDER_TOO_LARGE");
  }
  if (Object.keys(order).some(key => !ALLOWED_FIELDS.has(key))) {
    throw new HttpsError("invalid-argument", "DELIVERY_ORDER_INVALID_FIELDS");
  }
  const id = typeof order.id === "string" ? order.id.trim() : "";
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)
    || (order.orderType != null && order.orderType !== "delivery")
    || !["cod", "promptpay"].includes(order.paymentMethod)
    || !["self", "lalamove"].includes(order.deliveryProvider)
    || !Array.isArray(order.items) || order.items.length < 1 || order.items.length > 100
    || order.items.some(item => !item || typeof item !== "object" ||
      typeof item.name !== "string" || !Number.isFinite(item.price) || item.price < 0 ||
      !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 100)
    || !Number.isFinite(order.totalAmount) || order.totalAmount < 0
    || !Number.isFinite(order.subtotalAmount) || order.subtotalAmount < 0
    || typeof order.recipientName !== "string" || !order.recipientName.trim()
    || typeof order.recipientPhone !== "string" || !order.recipientPhone.trim()
    || typeof order.deliveryAddress !== "string" || !order.deliveryAddress.trim()
    || !Number.isFinite(order.deliveryLatitude) || Math.abs(order.deliveryLatitude) > 90
    || !Number.isFinite(order.deliveryLongitude) || Math.abs(order.deliveryLongitude) > 180
    || (order.deliveryLatitude === 0 && order.deliveryLongitude === 0)
    || (order.paymentMethod === "promptpay" && order.paymentQrMode !== "confirmed_order_5m" && order.bankTransferReviewFlow !== notification.FLOW && (
      !["matched", "manual_review"].includes(order.slipCheckStatus)
      || !order.paymentSlipPath || typeof order.paymentSlipPath !== "string"
      || !order.paymentSlipPath.startsWith("tenants/" + tenantId + "/payment-slips/" + id + "/")
    ))) {
    throw new HttpsError("invalid-argument", "DELIVERY_ORDER_INVALID");
  }
  if(order.paymentQrMode != null && (order.paymentQrMode !== "confirmed_order_5m"
    || order.paymentMethod !== "promptpay"
    || order.paymentSlipPath || order.slipCheckStatus || order.paymentReviewRequired === true)) {
    throw new HttpsError("invalid-argument", "DELIVERY_QR_ORDER_INVALID");
  }
  if(order.bankTransferReviewFlow != null &&
    (order.bankTransferReviewFlow!==notification.FLOW||order.paymentQrMode!=null||
     order.paymentMethod!=="promptpay"||order.paymentSlipPath||order.slipCheckStatus||
     order.paymentReviewRequired===true||
     !/^(?:0[0-9]{9}|[0-9]{13})$/.test(order.paymentRecipientId||"")||
     (order.deliveryProvider==="lalamove"&&!qr.ID.test(order.lalamoveQuotationId||""))||
     order.items.length>60||order.items.some(item=>!qr.ID.test(item.menuId||""))))
    throw new HttpsError("invalid-argument","DELIVERY_NOTIFICATION_INVALID");
  if(order.bankTransferReviewFlow==null&&order.paymentRecipientId!=null)
    throw new HttpsError("invalid-argument","DELIVERY_NOTIFICATION_INVALID");
  return { tenantId, id, order };
}

// The legacy slip-first rail still requires a real server-issued proof.
// A public browser status or uploaded path is never sufficient evidence.
function authorizedSlipStatus(tenantId, id, order, proof, now = Date.now()) {
  if (!proof || proof.tenantId !== tenantId || proof.orderId !== id ||
      proof.status !== order.slipCheckStatus) return null;
  const pending = {...order, orderType:"delivery", paymentStatus:"pending_verification"};
  const checkedAt = proof.checkedAt?.toMillis?.() || Number(proof.checkedAtMillis || 0);
  if (!checkedAt || now < checkedAt || now - checkedAt > 15 * 60 * 1000) return null;
  if (proofValidForOrder(pending, proof, now)) return "matched";
  if (proof.status === "manual_review" && proof.providerAttempted === true &&
      proof.manualReviewEligible === true && proofBoundToOrder(pending, proof) &&
      allowManualReview({provider:"slip2go", status:"manual_review", proof:proof.manualReviewEvidence}))
    return "manual_review";
  return null;
}

async function createDeliveryOrderWithGuard(db, tenantId, id, order) {
  const tenantRef = db.collection("tenants").doc(tenantId);
  const settingsRef = tenantRef.collection("settings").doc("store");
  const orderRef = tenantRef.collection("orders").doc(id);
  const wantsQr=order.paymentQrMode==="confirmed_order_5m";
  const wantsNotification=order.bankTransferReviewFlow===notification.FLOW;
  if(wantsNotification&&!notification.demoEnabled(tenantId))
    throw new HttpsError("failed-precondition","DELIVERY_NOTIFICATION_DISABLED");
  if(wantsQr&&((order.deliveryProvider==="lalamove"&&!qr.ID.test(String(order.lalamoveQuotationId||"")))||
    !Array.isArray(order.items)||order.items.length>60||
    order.items.some(item=>!qr.ID.test(String(item.menuId||""))))){
    throw new HttpsError("invalid-argument","DELIVERY_QR_QUOTE_OR_CART_INVALID");
  }
  // Creation token never gets persisted; clients only ever see its digest.
  // Every public PromptPay order receives a unique capability ONLY in the
  // first create response. The public order document stores its SHA-256
  // digest, never the secret. QR five-minute orders keep the existing
  // separately verified QR capability path.
  const capability=order.paymentMethod==="promptpay"?randomBytes(32).toString("hex"):"";
  const capabilityHash=capability?createHash("sha256").update(capability).digest("hex"):"";
  return db.runTransaction(async transaction => {
    // Every transaction attempt re-reads store hours; a concurrent admin close
    // causes Firestore to retry and refuse the pending create.
    const cod = order.paymentMethod === "cod";
    const requiresCatalog = wantsQr || wantsNotification || cod;
    const needsQuote = requiresCatalog && order.deliveryProvider === "lalamove";
    const needsProof = !cod && !wantsQr && !wantsNotification;
    if(cod && needsQuote && !qr.ID.test(String(order.lalamoveQuotationId||"")))
      throw new HttpsError("failed-precondition","LALAMOVE_COD_UNAVAILABLE");
    // Batch independent reads in the same transaction. Preserve item order
    // even when multiple rows reference the same menu.
    const refs = [tenantRef, settingsRef, orderRef];
    const quoteIndex = needsQuote ? refs.push(tenantRef.collection("deliveryCheckoutQuotes").doc(String(order.lalamoveQuotationId||"invalid")))-1 : -1;
    const proofIndex = needsProof ? refs.push(tenantRef.collection("deliverySlipChecks").doc(id))-1 : -1;
    const menuIndices = new Map();
    if(requiresCatalog) for(const item of order.items){
      const menuId=String(item.menuId||"");
      if(!menuIndices.has(menuId)) menuIndices.set(menuId,refs.push(tenantRef.collection("menus").doc(menuId))-1);
    }
    const [snapshots, allocation] = await Promise.all([
      transaction.getAll(...refs),
      prepareRestaurantBillNumber(transaction,tenantRef),
    ]);
    const [tenantSnap, settingsSnap, existingOrder] = snapshots;
    const batchQuote=quoteIndex>=0?snapshots[quoteIndex]:null;
    const menuDocs=requiresCatalog?order.items.map(item=>snapshots[menuIndices.get(String(item.menuId||""))]):[];
    if (!tenantSnap.exists || !settingsSnap.exists) {
      throw new HttpsError("not-found", "DELIVERY_STORE_STATUS_UNAVAILABLE");
    }
    const tenantData=tenantSnap.data()||{};
    if(tenantData.active===false||tenantData.operationalSuspended===true||
      tenantData.revenueShareSuspended===true||
      ["expired","suspended"].includes(String(tenantData.subscriptionStatus||"").toLowerCase())||
      String(tenantData.status||"").toLowerCase()==="suspended")
      throw new HttpsError("failed-precondition","M7_PUBLIC_STOREFRONT_SUSPENDED");
    const type = String(tenantSnap.data()?.businessType || "both");
    if (!["both", "restaurant_cafe"].includes(type)) {
      throw new HttpsError("permission-denied", "DELIVERY_BUSINESS_DISABLED");
    }
    const store = settingsSnap.data() || {};
    if(cod && (store.deliveryCodEnabled === false ||
      String(store.deliveryProvider || "self") !== order.deliveryProvider ||
      (order.deliveryProvider === "lalamove" && store.deliveryLalamoveCodOptIn !== true))) {
      throw new HttpsError("failed-precondition", "DELIVERY_COD_DISABLED");
    }
    if (order.paymentMethod === "promptpay" && store.deliveryPromptPayEnabled === false) {
      throw new HttpsError("failed-precondition", "DELIVERY_PROMPTPAY_DISABLED");
    }
    if (!getDeliveryOpeningStatus(store, new Date()).open) {
      throw new HttpsError("failed-precondition", "DELIVERY_STORE_CLOSED");
    }
    if (existingOrder.exists) {
      throw new HttpsError("already-exists", "DELIVERY_ORDER_ALREADY_EXISTS");
    }
    let authoritativeQr=null;
    if(wantsQr){
      if(tenantSnap.data()?.active!==true)
        throw new HttpsError("failed-precondition","DELIVERY_QR_PILOT_DISABLED");
      const quote=batchQuote;
      const now=Date.now();
      try{
        const payeeId=qr.payee(store);
        const rev=qr.storeQrRevision(settingsSnap);
        if(!rev)throw Error("QR_RECEIVER_UNCONFIRMED");
        qr.verifyPublicQrOrder({...order,tenantId},menuDocs,quote,store,now);
        authoritativeQr={
          paymentQrMode:"confirmed_order_5m",paymentQrStartedAtUTC:new Date(now).toISOString(),
          paymentQrExpiresAtUTC:new Date(now+qr.QR_DURATION_MS).toISOString(),
          paymentQrReceiverRevision:rev,
          promptPayQRRecipientId:payeeId,
          promptPayQRRecipientName:String(store.promptPayName||store.promptPayAccountName||store.shopName||"").trim().slice(0,100),
          paymentQrCapabilityDigest:capabilityHash,
          paymentQrSlipFallbackStatus:"not_required",
        };
      }catch(err){throw new HttpsError("failed-precondition",String(err.message||"DELIVERY_QR_UNCONFIRMED"));}
    }
    let authoritativeNotification=null;
    if(wantsNotification){
      try{
        if(tenantData.active!==true)throw Error("DELIVERY_NOTIFICATION_DISABLED");
        const menus=menuDocs;
        const evidence=order.deliveryProvider==="lalamove"?batchQuote:await transaction.get(db.collection("deliveryRouteCache").doc(notification.routeKey(tenantId,store,order)));
        authoritativeNotification=notification.canonical(tenantId,settingsSnap,order,menus,evidence);
      }catch(err){throw new HttpsError("failed-precondition",String(err.message||"DELIVERY_NOTIFICATION_UNCONFIRMED"));}
    }
    let authoritativeCod=null;
    if(cod){
      try {
        const menus=menuDocs;
        const now=Date.now();
        let quote=null,baseFee=0,zone;
        if(order.deliveryProvider==="lalamove"){
          if(!qr.ID.test(String(order.lalamoveQuotationId||"")))throw Error("LALAMOVE_COD_UNAVAILABLE");
          quote=batchQuote;
          const q=quote.data()||{};
          if(!quote.exists||!Array.isArray(q.specialRequests)||!q.specialRequests.includes("CASH_ON_DELIVERY"))throw Error("LALAMOVE_COD_UNAVAILABLE");
          const distance=Number(q.distanceKm);
          if(Number(store.deliveryMaxDistanceKm)>0&&(!Number.isFinite(distance)||distance<=0||distance>Number(store.deliveryMaxDistanceKm)))throw Error("DELIVERY_DISTANCE_EXCEEDED");
          baseFee=Number(q.fee);zone={id:"lalamove",label:"Lalamove"};
        }else{
          const routes=require("./google-delivery").__test;
          if(Number.isFinite(store.storeLatitude)&&Number.isFinite(store.storeLongitude)){
            const key=notification.routeKey(tenantId,store,order);
            const snap=await transaction.get(db.collection("deliveryRouteCache").doc(key));
            const r=snap.data()||{},at=r.updatedAt?.toMillis?.()||0;
            if(!snap.exists||r.tenantId!==tenantId||!at||at>now||now-at>=86400000||
              r.origin?.latitude!==store.storeLatitude||r.origin?.longitude!==store.storeLongitude||
              r.destination?.latitude!==order.deliveryLatitude||r.destination?.longitude!==order.deliveryLongitude)throw Error("DELIVERY_COD_ROUTE_REQUIRED");
            const result=routes.routeResult(r,store);
            if(!result.inRange||!result.zone)throw Error("DELIVERY_COD_ROUTE_REQUIRED");
            zone=result.zone;
          }else{
            zone=routes.deliveryZones(store).find(x=>x.id===order.deliveryZone&&x.id!=="pickup");
            if(!zone)throw Error("DELIVERY_COD_ROUTE_REQUIRED");
          }
          baseFee=Number(zone.fee);
        }
        if(!Number.isFinite(baseFee)||baseFee<0||Number(order.deliveryBaseFee)!==baseFee||order.deliveryZone!==zone.id)throw Error("DELIVERY_COD_FEE_CHANGED");
        qr.verifyPublicQrOrder({...order,tenantId},menus,quote,store,now,"cod");
        const items=order.items.map((item,i)=>({menuId:item.menuId,name:String(menus[i].data().name||""),price:item.isGift===true?0:Number(menus[i].data().price),qty:item.qty,note:String(item.note||"").slice(0,300),cancelled:false,...(item.isGift===true?{isGift:true}:{})}));
        authoritativeCod={items,deliveryZoneLabel:zone.label,deliveryCodAuthorized:true,paymentSlipPath:"",paymentSlipUrl:"",paymentReviewRequired:false,slipCheckStatus:"",...(order.deliveryProvider==="lalamove"?{lalamoveCodEnabled:true,lalamoveCodAmount:order.totalAmount,lalamoveDispatchStatus:"cod_manual_arrangement_required",lalamoveDispatchRequiresApproval:true}:{lalamoveCodEnabled:false,lalamoveCodAmount:0})};
      }catch(err){throw new HttpsError("failed-precondition",String(err.message||"DELIVERY_COD_UNCONFIRMED"));}
    }
    let authorizedStatus = "";
    if (!cod && !authoritativeQr && !authoritativeNotification) {
      const proofSnap = snapshots[proofIndex];
      authorizedStatus = authorizedSlipStatus(tenantId, id, order, proofSnap.data());
      if (!proofSnap.exists || !authorizedStatus)
        throw new HttpsError("failed-precondition", "DELIVERY_SLIP_PROOF_NOT_CONFIRMED");
    }
    const safeOrder = Object.fromEntries(
      Object.entries(order).filter(([key]) => ALLOWED_FIELDS.has(key))
    );
    // No privileged payment statuses or audit fields can be supplied by public clients.
    delete safeOrder.paymentQrMode;
    delete safeOrder.bankTransferReviewFlow;
    delete safeOrder.paymentRecipientId;
    delete safeOrder.slipVerificationStatus;
    delete safeOrder.paymentStatus;
    delete safeOrder.status;
    delete safeOrder.slipCheckStatus;
    delete safeOrder.paymentReviewRequired;
    delete safeOrder.paymentSlipUrl;
    const billNo=allocation.commit();
    transaction.create(orderRef, {
      ...(authoritativeNotification?{
        recipientName:order.recipientName.trim().slice(0,150),
        recipientPhone:order.recipientPhone.trim().slice(0,30),
        deliveryAddress:order.deliveryAddress.trim().slice(0,500),
        deliveryLatitude:order.deliveryLatitude,deliveryLongitude:order.deliveryLongitude,
        note:String(order.note||"").slice(0,300),paymentMethod:"promptpay",
        ...authoritativeNotification,
      }:safeOrder),
      id, billNo, tenantId, shopId: tenantId, orderType: "delivery",
      tableCode: "DELIVERY", tableToken: "", tableName: "",
      status: "pending",
      ...(authoritativeQr||{}),
      ...(authoritativeCod||{}),
      ...(authoritativeNotification?{customerCorrectionCapabilityDigest:capabilityHash}:
        authoritativeQr?{slipCheckStatus:"",paymentReviewRequired:false,paymentSlipPath:""}:
        capability?{customerCorrectionCapabilityDigest:capabilityHash,
          paymentCorrectionRevision:0,
          slipCheckStatus:authorizedStatus,
          paymentReviewRequired:authorizedStatus==="manual_review",
          paymentSlipUrl:""}:{}),
      paymentStatus: order.paymentMethod === "promptpay" ? "pending_verification" : "unpaid",
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    return { id, billNo,
      ...(capability?{paymentCorrectionCapability:capability}:{}),
      ...(authoritativeQr?{paymentQrMode:"confirmed_order_5m"}:{}),
      ...(authoritativeNotification?{bankTransferReviewFlow:notification.FLOW}:{}),
    };
  });
}

exports.submitPublicDeliveryOrder = onCall(
  { region: REGION, timeoutSeconds: 35, memory: "256MiB", cpu: "gcf_gen1", concurrency: 1, maxInstances: 3 },
  async request => {
    const { tenantId, id, order } = validateSubmission(request.data);
    if (order.paymentMethod === "promptpay" && order.paymentQrMode !== "confirmed_order_5m")
      throw new HttpsError("failed-precondition", "LEGACY_SLIP_PAYMENT_RETIRED");
    return createDeliveryOrderWithGuard(getFirestore(), tenantId, id, order);
  }
);

// UI discovery is deliberately limited to local synthetic fixtures. Intake
// still independently validates every order in its own transaction.
exports.getPublicDeliveryNotificationAvailability = onCall(
  {region: REGION, timeoutSeconds: 15, memory: "256MiB", cpu: "gcf_gen1", maxInstances: 2},
  async request => {
    const id = request.data?.tenantId;
    const disabled = {enabled:false,mode:"none",demoOnly:true,paymentVerified:false};
    if(typeof id!=="string"||!notification.demoEnabled(id))return disabled;
    const tenant=getFirestore().collection("tenants").doc(id);
    const [shop,settings]=await Promise.all([tenant.get(),tenant.collection("settings").doc("store").get()]);
    const row=shop.data()||{},store=settings.data()||{};
    if(row.active!==true||row.operationalSuspended===true||row.revenueShareSuspended===true||
      ["expired","suspended"].includes(row.subscriptionStatus)||row.status==="suspended"||
      !["both","restaurant_cafe"].includes(row.businessType||"both")||
      store.deliveryPromptPayEnabled===false||store.deliveryPromotion?.freeGift?.enabled===true||
      !getDeliveryOpeningStatus(store,new Date()).open)return disabled;
    const provider=String(store.deliveryProvider||"self");
    if(!["self","lalamove"].includes(provider)||
      provider==="lalamove"&&Number(store.deliveryMaxDistanceKm)>0||
      provider==="self"&&(!Number.isFinite(store.storeLatitude)||!Number.isFinite(store.storeLongitude)||
      (store.storeLatitude===0&&store.storeLongitude===0)))return disabled;
    try{
      if(!require("./payment-companion-receiver").receiverRevision(settings))return disabled;
      return {enabled:true,mode:notification.FLOW,provider,recipientId:qr.payee(store),demoOnly:true,paymentVerified:false};
    }catch{return disabled;}
  }
);

// Export pure helpers for regression tests without touching a live tenant.
exports.__test = { validateSubmission, createDeliveryOrderWithGuard, authorizedSlipStatus, ALLOWED_FIELDS };
