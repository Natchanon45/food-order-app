const { HttpsError, onCall } = require("./managed-email-callable");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { createHmac, randomUUID } = require("crypto");

const REGION = "asia-southeast1";
const PRIVATE_COLLECTION = "platformPrivateSettings";

async function assertSuperAdmin(auth) {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "Authentication required");
  const profile = (await getFirestore().collection("users").doc(auth.uid).get()).data();
  if (!profile || profile.active === false || profile.role !== "super_admin") {
    throw new HttpsError("permission-denied", "Super admin permission required");
  }
  return profile;
}

function mask(value = "") {
  const text = String(value || "").trim();
  return text ? `••••••••${text.slice(-4)}` : "";
}

function timestampIso(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return null;
}

async function privateData(id) {
  const snapshot = await getFirestore().collection(PRIVATE_COLLECTION).doc(id).get();
  return snapshot.exists ? snapshot.data() || {} : {};
}

function cleanSecret(value, max = 1024) {
  const text = String(value || "").trim();
  if (text.length > max) throw new HttpsError("invalid-argument", "Secret value is too long");
  return text;
}

function googleStatus(data = {}) {
  const maps = String(data.mapsBrowserKey || "");
  const routes = String(data.routesApiKey || "");
  const vision = String(data.visionApiKey || "");
  return {
    storageReady: true,
    mapsBrowserConfigured: Boolean(maps),
    mapsBrowserMasked: mask(maps),
    routesApiConfigured: Boolean(routes),
    routesApiMasked: mask(routes),
    visionApiConfigured: Boolean(vision),
    visionApiMasked: mask(vision),
    serverApiConfigured: Boolean(routes),
    serverApiMasked: mask(routes),
  };
}

function validBrandingPath(value = "", kind = "") {
  const path = String(value || "").trim();
  if (!path) return "";
  const prefixes = { logo: "logo-", favicon: "favicon-", appIcon: "app-icon-" };
  const prefix = prefixes[kind];
  if (!prefix || !path.startsWith(`platform-branding/${prefix}`)) {
    throw new HttpsError("invalid-argument", "PLATFORM_BRANDING_PATH_INVALID");
  }
  if (!/\.(?:png|jpe?g|webp|ico)$/i.test(path)) {
    throw new HttpsError("invalid-argument", "PLATFORM_BRANDING_PATH_INVALID");
  }
  return path;
}

function brandingPayload(data = {}) {
  const logoPath = String(data.logoPath || "");
  const faviconPath = String(data.faviconPath || "");
  const appIconPath = String(data.appIconPath || "");
  return {
    logoPath,
    faviconPath,
    appIconPath,
    logoConfigured: Boolean(logoPath),
    faviconConfigured: Boolean(faviconPath),
    appIconConfigured: Boolean(appIconPath),
  };
}

exports.getPlatformBranding = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  const snapshot = await getFirestore().collection("platformSettings").doc("branding").get();
  return { item: brandingPayload(snapshot.exists ? snapshot.data() : {}) };
});

exports.updatePlatformBranding = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  const ref = getFirestore().collection("platformSettings").doc("branding");
  const snapshot = await ref.get();
  const current = snapshot.exists ? snapshot.data() || {} : {};
  const data = request.data || {};
  const next = {
    logoPath: data.clearLogo === true ? "" : (
      Object.prototype.hasOwnProperty.call(data, "logoPath") && data.logoPath
        ? validBrandingPath(data.logoPath, "logo") : String(current.logoPath || "")
    ),
    faviconPath: data.clearFavicon === true ? "" : (
      Object.prototype.hasOwnProperty.call(data, "faviconPath") && data.faviconPath
        ? validBrandingPath(data.faviconPath, "favicon") : String(current.faviconPath || "")
    ),
    appIconPath: data.clearAppIcon === true ? "" : (
      Object.prototype.hasOwnProperty.call(data, "appIconPath") && data.appIconPath
        ? validBrandingPath(data.appIconPath, "appIcon") : String(current.appIconPath || "")
    ),
  };

  await ref.set({
    id: "branding",
    tenantId: "__platform__",
    ...next,
    updatedBy: request.auth.uid,
    updatedByEmail: request.auth.token?.email || "",
    updatedAt: FieldValue.serverTimestamp(),
    updatedAtMs: Date.now(),
  }, { merge: true });

  const oldPaths = [current.logoPath, current.faviconPath, current.appIconPath]
    .map(value => String(value || "").trim())
    .filter(Boolean);
  const nextPaths = new Set(Object.values(next).filter(Boolean));
  for (const oldPath of oldPaths) {
    if (!nextPaths.has(oldPath) && oldPath.startsWith("platform-branding/")) {
      await getStorage().bucket().file(oldPath).delete().catch(() => {});
    }
  }
  return { ok: true, item: brandingPayload(next) };
});

exports.getPlatformGoogleApis = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  return { item: googleStatus(await privateData("googleApis")) };
});

exports.updatePlatformGoogleApis = onCall({ region: REGION }, async request => {
  await assertSuperAdmin(request.auth);
  const current = await privateData("googleApis");
  const next = { ...current };
  const data = request.data || {};
  const fields = [
    ["mapsBrowserKey", "clearMapsBrowserKey"],
    ["routesApiKey", "clearRoutesApiKey"],
    ["visionApiKey", "clearVisionApiKey"],
  ];
  for (const [key, clearKey] of fields) {
    if (data[clearKey] === true) next[key] = "";
    else {
      const incoming = cleanSecret(data[key], 512);
      if (incoming) next[key] = incoming;
    }
  }
  await getFirestore().collection(PRIVATE_COLLECTION).doc("googleApis").set({
    ...next,
    updatedBy: request.auth.uid,
    updatedByEmail: request.auth.token?.email || "",
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { item: googleStatus(next) };
});

// Legacy API names deliberately retained to fail closed for cached clients.
const retiredSlip = require("./retired-slip-payment");
exports.getPlatformSlipVerification = retiredSlip.getPlatformSlipVerification;
exports.updatePlatformSlipVerification = retiredSlip.updatePlatformSlipVerification;
exports.testPlatformSlipVerification = retiredSlip.testPlatformSlipVerification;

function lalamovePrefixesValid(data = {}) {
  const env = data.environment === "production" ? "production" : "sandbox";
  const key = String(data.apiKey || "");
  const secret = String(data.apiSecret || "");
  if (!key || !secret) return false;
  return key.startsWith(env === "production" ? "pk_prod" : "pk_test")
    && secret.startsWith(env === "production" ? "sk_prod" : "sk_test");
}

function lalamoveStatus(data = {}) {
  const environment = data.environment === "production" ? "production" : "sandbox";
  const apiKey = String(data.apiKey || "");
  const apiSecret = String(data.apiSecret || "");
  const verifiedAt = timestampIso(data.connectionVerifiedAt);
  const prefixesValid = lalamovePrefixesValid({ environment, apiKey, apiSecret });
  return {
    storageReady: true,
    environment,
    apiKeyConfigured: Boolean(apiKey),
    apiKeyMasked: mask(apiKey),
    apiSecretConfigured: Boolean(apiSecret),
    apiSecretMasked: mask(apiSecret),
    prefixesValid,
    connectionVerified: Boolean(verifiedAt),
    connectionVerifiedAt: verifiedAt,
    ready: Boolean(apiKey && apiSecret && prefixesValid && verifiedAt),
    market: "TH",
  };
}

// Reduce per-instance CPU allocation for these low-throughput admin operations.
const LALAMOVE_ADMIN_OPTIONS = { region: REGION, timeoutSeconds: 30, memory: "256MiB", cpu: "gcf_gen1", concurrency: 1, maxInstances: 2 };

async function lalamoveRequest(data, method, path, body = null) {
  const environment = data.environment === "production" ? "production" : "sandbox";
  const apiKey = String(data.apiKey || "");
  const apiSecret = String(data.apiSecret || "");
  if (!apiKey || !apiSecret) return { ok: false, status: 0, message: "LALAMOVE_CREDENTIALS_REQUIRED", requestId: randomUUID(), json: {} };
  const host = environment === "production" ? "https://rest.lalamove.com" : "https://rest.sandbox.lalamove.com";
  const bodyText = body === null ? "" : JSON.stringify(body);
  const timestamp = String(Date.now());
  const raw = `${timestamp}\r\n${method}\r\n${path}\r\n\r\n${bodyText}`;
  const signature = createHmac("sha256", apiSecret).update(raw).digest("hex");
  const requestId = randomUUID();
  try {
    const response = await fetch(host + path, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `hmac ${apiKey}:${timestamp}:${signature}`,
        Market: "TH",
        "Request-ID": requestId,
        ...(body !== null ? { "Content-Type": "application/json" } : {}),
      },
      body: body === null ? undefined : bodyText,
      signal: AbortSignal.timeout(12000),
    });
    const json = await response.json().catch(() => ({}));
    const errors = Array.isArray(json?.errors) ? json.errors : [];
    const first = errors[0] || {};
    const message = String(json?.message || [first.id, first.message, first.detail].filter(Boolean).join(" "));
    return { ok: response.ok, status: response.status, message, requestId: String(json?.meta?.requestId || requestId), json };
  } catch (error) {
    console.warn("LALAMOVE_PLATFORM_REQUEST_FAILED", environment, path, requestId, error?.message || error);
    return { ok: false, status: 0, message: "LALAMOVE_CONNECTION_FAILED", requestId, json: {} };
  }
}

exports.getPlatformLalamove = onCall(LALAMOVE_ADMIN_OPTIONS, async request => {
  await assertSuperAdmin(request.auth);
  return { item: lalamoveStatus(await privateData("lalamove")) };
});

exports.updatePlatformLalamove = onCall(LALAMOVE_ADMIN_OPTIONS, async request => {
  await assertSuperAdmin(request.auth);
  const data = request.data || {};
  const environment = data.environment === "production" ? "production" : data.environment === "sandbox" ? "sandbox" : null;
  if (!environment) throw new HttpsError("invalid-argument", "Lalamove environment is invalid");
  const current = await privateData("lalamove");
  const next = { ...current, environment };
  if (data.clearApiKey === true) next.apiKey = "";
  else {
    const incoming = cleanSecret(data.apiKey, 512);
    if (incoming) next.apiKey = incoming;
  }
  if (data.clearApiSecret === true) next.apiSecret = "";
  else {
    const incoming = cleanSecret(data.apiSecret, 512);
    if (incoming) next.apiSecret = incoming;
  }
  const changed = environment !== (current.environment || "sandbox")
    || String(next.apiKey || "") !== String(current.apiKey || "")
    || String(next.apiSecret || "") !== String(current.apiSecret || "");
  const write = {
    ...next,
    updatedBy: request.auth.uid,
    updatedByEmail: request.auth.token?.email || "",
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (changed) write.connectionVerifiedAt = null;
  await getFirestore().collection(PRIVATE_COLLECTION).doc("lalamove").set(write, { merge: true });
  if (changed) next.connectionVerifiedAt = null;
  return { item: lalamoveStatus(next) };
});

exports.testPlatformLalamove = onCall(LALAMOVE_ADMIN_OPTIONS, async request => {
  await assertSuperAdmin(request.auth);
  const data = await privateData("lalamove");
  const ref = getFirestore().collection(PRIVATE_COLLECTION).doc("lalamove");
  if (!lalamovePrefixesValid(data)) {
    await ref.set({ connectionVerifiedAt: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    throw new HttpsError("failed-precondition", "LALAMOVE_CREDENTIAL_PREFIX_MISMATCH");
  }
  const result = await lalamoveRequest(data, "GET", "/v3/cities");
  if (!result.ok || !Array.isArray(result.json?.data) || !result.json.data.some(city => String(city?.locode || "").startsWith("TH "))) {
    if (result.status === 401 || result.status === 403 || result.ok) {
      await getFirestore().runTransaction(async tx => {
        const current = (await tx.get(ref)).data() || {};
        if (["environment", "apiKey", "apiSecret"].every(key => current[key] === data[key]))
          tx.set(ref, { connectionVerifiedAt: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      });
    }
    throw new HttpsError("unavailable", result.ok ? "LALAMOVE_TH_MARKET_NOT_AVAILABLE" : "LALAMOVE_CONNECTION_FAILED", { requestId: result.requestId, providerStatus: result.status });
  }
  const now = new Date();
  await getFirestore().runTransaction(async tx => {
    const current = (await tx.get(ref)).data() || {};
    if (["environment", "apiKey", "apiSecret"].some(key => current[key] !== data[key]))
      throw new HttpsError("aborted", "LALAMOVE_VERIFICATION_STALE");
    tx.set(ref, {
      connectionVerifiedAt: now,
      updatedBy: request.auth.uid,
      updatedByEmail: request.auth.token?.email || "",
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  return { ok: true, requestId: result.requestId, item: lalamoveStatus({ ...data, connectionVerifiedAt: now }) };
});

exports.registerPlatformLalamoveWebhook = onCall(LALAMOVE_ADMIN_OPTIONS, async request => {
  await assertSuperAdmin(request.auth);
  const data = await privateData("lalamove");
  if (!lalamoveStatus(data).ready) throw new HttpsError("failed-precondition", "LALAMOVE_PLATFORM_NOT_READY");
  const urlText = String(request.data?.url || "").trim();
  let url;
  try { url = new URL(urlText); } catch { throw new HttpsError("invalid-argument", "LALAMOVE_WEBHOOK_PUBLIC_HTTPS_REQUIRED"); }
  if (url.protocol !== "https:" || !url.hostname || ["localhost", "127.0.0.1", "::1"].includes(url.hostname.toLowerCase()) || url.pathname !== "/api/lalamove/webhook") {
    throw new HttpsError("invalid-argument", "LALAMOVE_WEBHOOK_PUBLIC_HTTPS_REQUIRED");
  }
  const result = await lalamoveRequest(data, "PATCH", "/v3/webhook", { data: { url: urlText } });
  if (!result.ok) throw new HttpsError("unavailable", result.message || "LALAMOVE_WEBHOOK_SETUP_FAILED", { requestId: result.requestId });
  return { ok: true, url: String(result.json?.data?.url || urlText), requestId: result.requestId };
});
