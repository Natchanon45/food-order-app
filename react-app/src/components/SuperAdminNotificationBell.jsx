import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/auth/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { useLocation } from "react-router-dom";
import { superAdminReviewWorkspaceRoute } from "@/data/superAdminReviewWorkspaceRoute.mjs";
import { createReviewArrivalTracker, createReviewMessageChime } from "@/data/platformReviewAlerts.mjs";
import {
  getTenantLalamoveWallet,
  listPlatformRevenueSharePayments,
  listTenants,
} from "@/data/platformTenantService";
import "@/ui/super-admin-notification-bell.css";

const EMPTY = { items: [], total: 0, counts: { wallet: 0, platform: 0, daily: 0 }, partial: false, errors: [] };
const dictionary = {
  th: {
    title: "การแจ้งเตือน", pending: "รอตรวจสอบ", all: "ทั้งหมด", empty: "ไม่มีสลิปที่รอตรวจสอบ",
    loading: "กำลังโหลดรายการ", error: "โหลดการแจ้งเตือนไม่สำเร็จ", partial: "บางระบบยังไม่สามารถโหลดข้อมูลได้",
    refresh: "รีเฟรช", close: "ปิดการแจ้งเตือน", open: "เปิดการแจ้งเตือน", unit: "บาท",
    wallet: "คำร้องเติมเครดิต Lalamove", platform: "สลิปค่าบริการแพลตฟอร์ม",
    daily: "สลิปส่วนแบ่งรายวัน", review: "แตะเพื่อตรวจสอบสลิป",
    zero: "ยังไม่มีรายการที่ส่งเข้าคิวรอ Superadmin ตรวจ",
    explain: "รายการจะแสดงเมื่อร้านค้าส่งสลิปแล้วและระบบบันทึกคำร้องที่ต้องตรวจด้วยคนเท่านั้น การเลือกภาพเฉย ๆ หรือผลการส่งที่ยังไม่ยืนยัน ไม่ถือเป็นคำร้องอนุมัติ",
    incomplete: "ข้อมูลไม่ครบ กรุณารีเฟรชเพื่อตรวจคิวอีกครั้ง",
    sourceWallet: "Lalamove", sourcePlatform: "ค่าบริการ", sourceDaily: "ส่วนแบ่งรายวัน",
    unknown: "ตรวจสอบคิวไม่สำเร็จ",
    enableAlerts: "เปิดการแจ้งเตือนด้วยเสียง", disableAlerts: "ปิดการแจ้งเตือนด้วยเสียง",
    alertsPending: "เปิดเสียงแจ้งเตือนเป็นค่าเริ่มต้น • คลิกหรือกดปุ่มหนึ่งครั้งเพื่อให้ Browser พร้อมเล่นเสียง",
    alertsReady: "เปิดเสียงแจ้งเตือนแล้ว • เสียงจะดังเมื่อมีคำขอหรือยอดเติมใหม่",
    alertsBlocked: "Browser ไม่อนุญาตการแจ้งเตือน • เปิดเสียงในหน้านี้แล้ว",
    alertsSoundOnly: "Browser นี้ไม่รองรับการแจ้งเตือน • เปิดเสียงในหน้านี้แล้ว",
    alertsUnavailable: "ไม่สามารถเปิดเสียงแจ้งเตือนได้บน Browser นี้",
    newReview: "มีคำขอรอตรวจสอบใหม่", testSound: "ทดสอบเสียง",
  },
  en: {
    title: "Notifications", pending: "Pending review", all: "All", empty: "No slips awaiting review",
    loading: "Loading requests", error: "Unable to load notifications", partial: "Some review queues are currently unavailable",
    refresh: "Refresh", close: "Close notifications", open: "Open notifications", unit: "THB",
    wallet: "Lalamove credit top-up", platform: "Platform service payment",
    daily: "Daily revenue share slip", review: "Open this slip for review",
    zero: "No submitted receipts awaiting Superadmin review",
    explain: "Only submitted receipts durably queued for human review appear here. Selecting an image or an unconfirmed upload result does not authorize manual approval.",
    incomplete: "Results are incomplete; refresh to check again.",
    sourceWallet: "Lalamove", sourcePlatform: "Service fees", sourceDaily: "Daily share",
    unknown: "Review queue unavailable",
    enableAlerts: "Sound notifications on", disableAlerts: "Sound notifications off",
    alertsPending: "Sound notifications are on by default • interact with the page once to unlock browser audio",
    alertsReady: "Sound enabled • chime on new requests",
    alertsBlocked: "Browser notifications blocked • in-page sound enabled",
    alertsSoundOnly: "Browser notifications unsupported • in-page sound enabled",
    alertsUnavailable: "Cannot enable a sound on this browser",
    newReview: "New review request", testSound: "Test sound",
  },
};

function timeText(value, locale) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    timeZone: "Asia/Bangkok", day: "numeric", month: "short",
    hour: "2-digit", minute: "2-digit",
  }).format(date);
}

function moneyText(amount, locale) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return "";
  return new Intl.NumberFormat(locale === "th" ? "th-TH" : "en-GB", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(Number(amount));
}

const icons = { wallet: "bi-wallet2", platform: "bi-receipt-cutoff", daily: "bi-graph-up-arrow" };
const ALERT_SOUND_PREF_KEY = "penguin_superadmin_sound_alerts";

function storedSoundPreference() {
  try { return typeof window === "undefined" || window.localStorage.getItem(ALERT_SOUND_PREF_KEY) !== "off"; }
  catch { return true; }
}

function persistSoundPreference(enabled) {
  try { window.localStorage.setItem(ALERT_SOUND_PREF_KEY, enabled ? "on" : "off"); } catch {}
}

async function loadFirebasePlatformReviewInbox() {
  let partial = false;
  const items = [];
  const counts = { wallet: 0, platform: 0, daily: 0 };

  const [tenantsRes, revenueRes] = await Promise.allSettled([
    listTenants(),
    listPlatformRevenueSharePayments({ status: "pending" }),
  ]);

  const tenants = tenantsRes.status === "fulfilled" && Array.isArray(tenantsRes.value) ? tenantsRes.value : [];
  if (tenantsRes.status !== "fulfilled") partial = true;

  if (revenueRes.status === "fulfilled") {
    const revItems = Array.isArray(revenueRes.value?.items) ? revenueRes.value.items : [];
    for (const row of revItems) {
      if (String(row?.status || "").toLowerCase() !== "pending") continue;
      const id = String(row.id || "").trim();
      if (!id) continue;
      const tenantId = String(row?.tenant?.id || row?.tenantId || "").trim();
      const tenantName = String(row?.tenant?.name || row?.tenant?.slug || tenantId || "ร้านค้า").trim();
      counts.daily += 1;
      items.push({
        key: "daily:" + id,
        kind: "daily",
        id,
        tenantId,
        tenantName,
        amount: Number.isFinite(Number(row.amount)) ? Number(row.amount) : null,
        submittedAt: row.submittedAt || row.createdAt || null,
        href: "/admin/tenants?review=revenue&tenant=" + encodeURIComponent(tenantId),
      });
    }
  } else {
    partial = true;
  }

  const walletTenants = tenants.filter(t => String(t?.lalamove?.accountMode || "").toLowerCase() === "fod_central");
  const walletResults = await Promise.allSettled(
    walletTenants.slice(0, 12).map(async tenant => {
      const data = await getTenantLalamoveWallet({ tenantId: tenant.id });
      return { tenant, topups: Array.isArray(data?.item?.topups) ? data.item.topups : [] };
    }),
  );

  for (const res of walletResults) {
    if (res.status !== "fulfilled") {
      partial = true;
      continue;
    }
    const { tenant, topups } = res.value;
    for (const topup of topups) {
      if (String(topup?.status || "").toLowerCase() !== "pending") continue;
      const id = String(topup.id || "").trim();
      if (!id) continue;
      counts.wallet += 1;
      items.push({
        key: "wallet:" + id,
        kind: "wallet",
        id,
        tenantId: tenant.id,
        tenantName: String(tenant.name || tenant.slug || tenant.id),
        amount: Number.isFinite(Number(topup.amount)) ? Number(topup.amount) : null,
        submittedAt: topup.submittedAt || topup.createdAt || null,
        href: "/admin/tenants?review=wallet&tenant=" + encodeURIComponent(tenant.id),
      });
    }
  }

  items.sort((a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime());
  return { items, total: items.length, counts, partial, errors: [] };
}

export function SuperAdminNotificationBell() {
  const { profile } = useAuth();
  const { locale } = useI18n();
  const { pathname } = useLocation();
  const isAdmin = profile?.role === "super_admin" && superAdminReviewWorkspaceRoute(pathname);
  const strings = dictionary[locale] || dictionary.en;
  const root = useRef(null);
  const trigger = useRef(null);
  const sequence = useRef(0);
  const arrivals = useRef(createReviewArrivalTracker());
  const chime = useRef(null);
  const [soundEnabled, setSoundEnabled] = useState(storedSoundPreference);
  const alertsEnabled = useRef(soundEnabled);
  const [alertsStatus, setAlertsStatus] = useState(soundEnabled ? "pending" : "off");
  const [open, setOpen] = useState(false);
  const [inbox, setInbox] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    if (!isAdmin) return;
    const request = ++sequence.current;
    try {
      const next = await loadFirebasePlatformReviewInbox();
      if (request !== sequence.current) return;
      const newlyQueued = arrivals.current.observe(next);
      if (newlyQueued.length && alertsEnabled.current) {
        chime.current?.play();
        if (typeof window !== "undefined" && "Notification" in window && window.Notification.permission === "granted") {
          const first = newlyQueued[0];
          try {
            const toast = new window.Notification("PENGUIN • " + strings.newReview, {
              body: newlyQueued.length > 1
                ? (locale === "th" ? "มีคำขอใหม่ " + newlyQueued.length + " รายการ" : newlyQueued.length + " new requests")
                : first.tenantName + " • " + strings[first.kind],
              tag: "penguin-superadmin-new-review",
              silent: true,
            });
            toast.onclick = () => { window.focus(); window.location.assign(first.href); };
          } catch {}
        }
      }
      setInbox(next);
      setFailed(false);
    } catch {
      if (request !== sequence.current) return;
      setFailed(true);
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [isAdmin, locale, strings]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isAdmin, refresh]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let unmounted = false;
    const unlockFromGesture = () => {
      if (!alertsEnabled.current) return;
      if (!chime.current) chime.current = createReviewMessageChime(window);
      chime.current.arm().then(audible => {
        if (unmounted || !alertsEnabled.current) return;
        const native = window.isSecureContext && "Notification" in window ? window.Notification.permission : "unsupported";
        setAlertsStatus(audible ? (native === "granted" ? "ready" : native === "denied" ? "blocked" : "soundOnly") : "unavailable");
      }).catch(() => { if (!unmounted && alertsEnabled.current) setAlertsStatus("unavailable"); });
    };
    document.addEventListener("pointerdown", unlockFromGesture, { once: true, capture: true });
    document.addEventListener("keydown", unlockFromGesture, { once: true, capture: true });
    return () => {
      unmounted = true;
      document.removeEventListener("pointerdown", unlockFromGesture, true);
      document.removeEventListener("keydown", unlockFromGesture, true);
    };
  }, [isAdmin]);

  const testSound = async () => {
    if (!chime.current) chime.current = createReviewMessageChime(window);
    const ready = await chime.current.arm();
    const played = ready && chime.current.play();
    if (!played && alertsEnabled.current) setAlertsStatus("unavailable");
  };

  const toggleAlerts = async () => {
    if (alertsEnabled.current) {
      alertsEnabled.current = false;
      setSoundEnabled(false);
      persistSoundPreference(false);
      setAlertsStatus("off");
      return;
    }
    alertsEnabled.current = true;
    setSoundEnabled(true);
    persistSoundPreference(true);
    if (!chime.current) chime.current = createReviewMessageChime(window);
    const soundRequest = chime.current.arm();
    let nativeRequest = null;
    let nativeStatus = "unsupported";
    if (window.isSecureContext && "Notification" in window) {
      nativeStatus = window.Notification.permission;
      if (nativeStatus === "default") {
        try { nativeRequest = window.Notification.requestPermission(); }
        catch { nativeStatus = "denied"; }
      }
    }
    const audible = await soundRequest;
    if (nativeRequest) {
      try { nativeStatus = await nativeRequest; }
      catch { nativeStatus = "denied"; }
    }
    if (!audible && nativeStatus !== "granted") {
      setAlertsStatus("unavailable");
      return;
    }
    if (audible) chime.current?.play();
    setAlertsStatus(nativeStatus === "granted" ? "ready" : nativeStatus === "denied" ? "blocked" : "soundOnly");
  };

  useEffect(() => {
    if (!open) return undefined;
    const outside = event => {
      if (root.current && !root.current.contains(event.target)) setOpen(false);
    };
    const escape = event => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (!isAdmin) return null;
  const count = inbox.total;
  const incomplete = failed || inbox.partial;
  const shown = count > 99 ? "99+" : String(count);

  return (
    <div className="sa-review-bell" ref={root} data-superadmin-notification-root>
      <button
        ref={trigger}
        type="button"
        className={"sa-review-bell-trigger" + (open ? " is-open" : "")}
        aria-label={strings.open + " (" + count + ")" + (incomplete ? " · " + strings.unknown : "")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="saReviewNotificationPanel"
        title={incomplete ? strings.unknown : strings.pending + " · " + count}
        onClick={() => { setOpen(was => !was); void refresh(); }}
        data-superadmin-notification-bell
      >
        <i className="bi bi-bell-fill" aria-hidden="true"></i>
        {count > 0 ? <span className="sa-review-bell-count" data-superadmin-notification-count={count} aria-hidden="true">{shown}</span> : null}
        {incomplete ? <span className="sa-review-bell-alert" aria-label={strings.incomplete} data-superadmin-notification-incomplete>!</span> : null}
      </button>
      {open ? (
        <section id="saReviewNotificationPanel" className="sa-review-bell-popover" role="dialog" aria-label={strings.title} data-superadmin-notification-list>
          <div className="sa-review-bell-heading">
            <h2>{strings.title}</h2>
            <div className="sa-review-bell-heading-actions">
              <button type="button" aria-label={strings.refresh} title={strings.refresh} onClick={() => void refresh()}>
                <i className="bi bi-arrow-clockwise" aria-hidden="true"></i>
              </button>
              <button type="button" aria-label={strings.close} title={strings.close} onClick={() => { setOpen(false); trigger.current?.focus(); }}>
                <i className="bi bi-x-lg" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div className="sa-review-bell-filter">
            <span className="sa-review-bell-pill">{strings.pending} · {inbox.total}</span>
            <span className="sa-review-bell-category" data-superadmin-notification-wallet>{strings.sourceWallet} {inbox.counts.wallet}</span>
            <span className="sa-review-bell-category" data-superadmin-notification-platform>{strings.sourcePlatform} {inbox.counts.platform}</span>
            <span className="sa-review-bell-category" data-superadmin-notification-daily>{strings.sourceDaily} {inbox.counts.daily}</span>
          </div>
          <div className="sa-review-bell-alert-controls">
            <button
              type="button"
              data-superadmin-alerts-toggle
              aria-pressed={soundEnabled}
              data-sound-state={soundEnabled ? "on" : "off"}
              aria-label={soundEnabled ? strings.disableAlerts : strings.enableAlerts}
              title={soundEnabled ? strings.disableAlerts : strings.enableAlerts}
              onClick={() => void toggleAlerts()}
            >
              <i className={"bi " + (soundEnabled ? "bi-volume-up-fill" : "bi-volume-mute-fill")} aria-hidden="true"></i>
              {soundEnabled ? strings.enableAlerts : strings.disableAlerts}
            </button>
            <button type="button" data-superadmin-alerts-test-sound onClick={() => void testSound()} title={strings.testSound}>
              <i className="bi bi-volume-up" aria-hidden="true"></i> {strings.testSound}
            </button>
            {alertsStatus !== "off" ? (
              <small role="status" data-superadmin-alerts-status>
                {strings[alertsStatus === "pending" ? "alertsPending" : alertsStatus === "ready" ? "alertsReady" : alertsStatus === "blocked" ? "alertsBlocked" : alertsStatus === "soundOnly" ? "alertsSoundOnly" : "alertsUnavailable"]}
              </small>
            ) : null}
          </div>
          {failed ? <p className="sa-review-bell-warning" role="alert">{strings.error}</p> : null}
          {inbox.partial ? <p className="sa-review-bell-warning" role="status">{strings.partial}</p> : null}
          <div className="sa-review-bell-scroll">
            {inbox.items.map(item => (
              <a
                key={item.key}
                className="sa-review-bell-item"
                href={item.href}
                data-superadmin-notification-item={item.kind + ":" + item.id}
                title={strings.review}
              >
                <span className={"sa-review-bell-type sa-review-bell-type-" + item.kind}>
                  <i className={"bi " + icons[item.kind]} aria-hidden="true"></i>
                </span>
                <span className="sa-review-bell-item-copy">
                  <strong>{item.tenantName}</strong>
                  <span>{strings[item.kind]}{item.amount !== null ? " · " + moneyText(item.amount, locale) + " " + strings.unit : ""}</span>
                  <small>{timeText(item.submittedAt, locale)} · {strings.pending}</small>
                </span>
                <i className="bi bi-circle-fill sa-review-bell-dot" aria-hidden="true"></i>
              </a>
            ))}
            {!inbox.items.length ? (
              <div className="sa-review-bell-empty" data-superadmin-notification-empty>
                <i className={"bi " + (loading ? "bi-arrow-repeat" : "bi-bell-slash")} aria-hidden="true"></i>
                <span>{loading ? strings.loading : incomplete ? strings.incomplete : strings.zero}</span>
                {!loading && !incomplete ? <small>{strings.explain}</small> : null}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
