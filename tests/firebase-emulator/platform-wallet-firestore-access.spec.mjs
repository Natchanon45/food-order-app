import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const projectId = "demo-penguin-hybrid";
const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST || "";
const authEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST || "";
if (process.env.GCLOUD_PROJECT !== projectId ||
    !/^127\.0\.0\.1:\d+$/.test(firestoreEmulator) ||
    !/^127\.0\.0\.1:\d+$/.test(authEmulator)) {
  throw new Error("WALLET_RULES_REQUIRE_LOCAL_DEMO_AUTH_AND_FIRESTORE_EMULATORS");
}

process.env.METADATA_SERVER_DETECTION = "none";
const requireAdmin = createRequire(new URL("../../functions/package.json", import.meta.url));
const { initializeApp: initializeAdminApp, deleteApp: deleteAdminApp } = requireAdmin("firebase-admin/app");
const { getAuth: getAdminAuth } = requireAdmin("firebase-admin/auth");
const { getFirestore: getAdminFirestore } = requireAdmin("firebase-admin/firestore");
const requireClient = createRequire(new URL("../../react-app/package.json", import.meta.url));
const { deleteApp, initializeApp } = requireClient("firebase/app");
const { connectAuthEmulator, getAuth, signInWithEmailAndPassword } = requireClient("firebase/auth");
const {
  collection, connectFirestoreEmulator, deleteDoc, doc, documentId,
  getDocFromServer, getDocsFromServer, getFirestore, query, setDoc, updateDoc, where,
} = requireClient("firebase/firestore");
const [host, port] = firestoreEmulator.split(":");
const password = "EmulatorOnlyWalletRules!123";

test("tenant Wallet settings restrict client billing data and preserve storefront reads", async t => {
  const suffix = randomUUID().slice(0, 12);
  const tenantId = `wallet-rules-${suffix}`;
  const otherTenantId = `wallet-rules-other-${suffix}`;
  const admin = initializeAdminApp({ projectId }, "wallet-rules-setup-" + suffix);
  t.after(() => deleteAdminApp(admin));
  const users = {
    owner: { role: "owner", tenantId, active: true },
    admin: { role: "admin", tenantId, active: true },
    superAdmin: { role: "super_admin", active: true },
    cashier: { role: "cashier", tenantId, active: true },
    foreignAdmin: { role: "admin", tenantId: otherTenantId, active: true },
    inactiveAdmin: { role: "admin", tenantId, active: false },
    legacyUnverified: { role: "cashier", tenantId, active: true },
  };

  const adminDb = getAdminFirestore(admin);
  const batch = adminDb.batch();
  const wallet = adminDb.doc(`tenants/${tenantId}/settings/lalamoveWallet`);
  batch.set(wallet, { balance: 1000, currency: "THB" });
  batch.set(adminDb.doc(`tenants/${tenantId}/settings/store`), { name: "Demo storefront" });
  batch.set(adminDb.doc(`tenants/${otherTenantId}`), { active: true });
  batch.set(adminDb.doc(`tenants/${tenantId}`), {
    active: true,
    ownerUid: `wallet-owner-${suffix}`,
    ownerEmail: `wallet-legacyunverified-${suffix}@example.test`,
  });
  const identities = await Promise.all(Object.entries(users).map(async ([name, profile]) => {
    const uid = `wallet-${name.toLowerCase()}-${suffix}`;
    const email = `${uid}@example.test`;
    await getAdminAuth(admin).createUser({
      uid, email, password, emailVerified: name !== "legacyUnverified",
    });
    return { name, uid, email, profile };
  }));
  for (const { uid, profile } of identities) {
    batch.set(adminDb.doc(`users/${uid}`), profile);
  }
  await batch.commit();

  function newClient(name) {
    const app = initializeApp({ apiKey: "demo-api-key", projectId }, `wallet-rules-${name}-${suffix}`);
    t.after(() => deleteApp(app));
    const auth = getAuth(app);
    connectAuthEmulator(auth, "http://" + authEmulator, { disableWarnings: true });
    const db = getFirestore(app);
    connectFirestoreEmulator(db, host, Number(port));
    return { db, auth };
  }

  const publicClient = newClient("public").db;
  const clients = Object.fromEntries(await Promise.all(identities.map(async ({ name, email }) => {
    const { db, auth } = newClient(name);
    await signInWithEmailAndPassword(auth, email, password);
    return [name, db];
  })));

  function settings(db) {
    return collection(db, "tenants", tenantId, "settings");
  }

  function balance(db) {
    return doc(settings(db), "lalamoveWallet");
  }

  const denied = { code: "permission-denied" };
  await t.test("public direct storefront access and safe document-ID query still work", async () => {
    const storefront = await getDocFromServer(doc(settings(publicClient), "store"));
    assert.equal(storefront.data().name, "Demo storefront");
    const results = await getDocsFromServer(query(settings(publicClient), where(documentId(), "==", "store")));
    assert.deepEqual(results.docs.map(item => item.id), ["store"]);
  });

  await t.test("Wallet gets and unrestricted settings lists are denied outside permitted roles", async () => {
    for (const db of [publicClient, clients.cashier, clients.foreignAdmin, clients.inactiveAdmin, clients.legacyUnverified]) {
      await assert.rejects(getDocFromServer(balance(db)), denied);
      await assert.rejects(getDocsFromServer(settings(db)), denied);
    }
    await assert.rejects(getDocsFromServer(query(settings(publicClient),
      where(documentId(), "==", "lalamoveWallet"))), denied);
  });

  await t.test("tenant owner, tenant admin and global Super Admin keep access", async () => {
    for (const db of [clients.owner, clients.admin, clients.superAdmin]) {
      assert.equal((await getDocFromServer(balance(db))).data().balance, 1000);
      const results = await getDocsFromServer(settings(db));
      assert.deepEqual(results.docs.map(item => item.id), ["lalamoveWallet", "store"]);
    }
  });

  await t.test("Wallet changes require trusted backend writes", async () => {
    await assert.rejects(updateDoc(balance(clients.owner), { balance: 1100 }), denied);
    await assert.rejects(deleteDoc(balance(clients.superAdmin)), denied);
    const newWallet = doc(clients.superAdmin, "tenants", otherTenantId, "settings", "lalamoveWallet");
    await assert.rejects(setDoc(newWallet, { balance: 100 }), denied);
    assert.equal((await wallet.get()).data().balance, 1000);
  });
});
