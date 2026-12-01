// PromptPay readiness summary for Platform Collection Preferences.
export function describePlatformPromptPayReadiness(receiver, pairing, now = Date.now(), collection = null) {
  const known = receiver && receiver.storageReady === true && receiver.paymentRoutingEnabled === false &&
    typeof receiver.configured === "boolean" && Number.isSafeInteger(receiver.revision);
  const raw = known ? receiver.receiver : null;
  const bankConfigured = known ? receiver.configured && receiver.revision > 0 : null;
  const aliasConfigured = known ? Boolean(bankConfigured && raw && (
    raw.promptPayType === "phone" && /^0[0-9]{9}$/.test(raw.promptPayId || "") ||
    raw.promptPayType === "citizen" && /^[0-9]{13}$/.test(raw.promptPayId || "")
  )) : null;

  const pairingKnown = pairing?.ok === true && pairing.scope === "platform" &&
    (pairing.mode === "pairing_only" || pairing.mode === "notification_uat") &&
    (pairing.mode === "notification_uat" ? pairing.notificationEnabled === true : pairing.notificationEnabled === false) &&
    pairing.paymentRoutingEnabled === false && pairing.paymentVerified === false &&
    Array.isArray(pairing.devices) && pairing.devices.length <= 3 && pairing.devices.every(d =>
      typeof d.enabled === "boolean" && typeof d.connected === "boolean" && Number.isFinite(Date.parse(d.expiresAt))
    ) &&
    typeof pairing.receiver?.ready === "boolean" && typeof pairing.receiver?.confirmed === "boolean";

  const accountConfirmed = pairingKnown ? pairing.receiver.ready && pairing.receiver.confirmed : null;
  const connectedDevices = pairingKnown ? pairing.devices.filter(d => d.enabled && d.connected && Date.parse(d.expiresAt) > now) : [];
  const devicePaired = pairingKnown ? connectedDevices.length > 0 : null;
  const hasNoticeActivity = pairingKnown && Array.isArray(pairing.notices) && pairing.notices.length > 0;
  const hasTestEvent = pairingKnown ? connectedDevices.some(d => Number.isFinite(Date.parse(d.lastTestAt)) && Date.parse(d.lastTestAt) <= now) : false;
  const connectionTested = pairingKnown ? Boolean(hasTestEvent || hasNoticeActivity) : null;

  const notificationChannelActive = Boolean(
    pairingKnown &&
    pairing.mode === "notification_uat" &&
    pairing.notificationEnabled === true &&
    bankConfigured === true &&
    aliasConfigured === true &&
    accountConfirmed === true &&
    devicePaired === true
  );
  const paymentChannelReady = notificationChannelActive;
  const collectionSaved = Boolean(collection?.configured === true && collection?.selectedMethod === "bank_transfer");
  const payable = Boolean(paymentChannelReady && (collection ? collectionSaved : true));

  return {
    bankConfigured,
    aliasConfigured,
    accountConfirmed,
    devicePaired,
    connectionTested,
    paymentChannelReady,
    payable,
  };
}
