import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";
import { createOrderAlertAudioController } from "./orderAlertAudio";
import { deliveryKitchenAdmitted } from "../data/deliveryKitchenGate";
import { cashierOrderAlertEligible } from "./orderAlertEligibility";
import { browserOrderNotificationAvailable, orderArrivalWebAlert,
  readOrderAlertPreference, writeOrderAlertPreference } from "../data/orderAlertPreferences.mjs";
import "@/ui/order-alert-notifier.css";

const initialEnabled = surface => {
  try { return readOrderAlertPreference(
    typeof window === "undefined" ? null : window.localStorage, surface,
  ); } catch { return true; }
};
const initialPermission = () => typeof window !== "undefined" &&
  window.isSecureContext && "Notification" in window
    ? window.Notification.permission : "unsupported";
const CLOSED = new Set(["paid", "completed", "cancelled", "deleted", "voided"]);

function actualOrder(order) {
  if (!order?.id || CLOSED.has(String(order.status || "").toLowerCase())) return false;
  return (Array.isArray(order.items) ? order.items : []).some(
    item => !item?.cancelled && Number(item?.qty || 0) > 0,
  );
}

export function CashierOrderNotifier({ orders = [], onToast, surface = "cashier" }) {
  const { t } = useI18n();
  const [enabled, setEnabledState] = useState(() => initialEnabled(surface));
  const [webPermission, setWebPermission] = useState(initialPermission);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const [armed, setArmed] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState({ chimeReady: false, speechReady: false, mode: "locked", error: "" });
  const seenRef = useRef(new Set());
  const initializedRef = useRef(false);
  const titleTimerRef = useRef(null);
  const titleResetTimerRef = useRef(null);
  const controllerRef = useRef(null);
  const announcementChainRef = useRef(Promise.resolve());

  if (!controllerRef.current) controllerRef.current = createOrderAlertAudioController();

  const rows = useMemo(
    () => orders.filter(actualOrder)
      .filter(order => cashierOrderAlertEligible(order, surface))
      .filter(order => surface !== "kitchen" || deliveryKitchenAdmitted(order)),
    [orders, surface],
  );

  useEffect(() => controllerRef.current.subscribe(setVoiceStatus), []);
  // Match Superadmin: a single notification bell opens all settings.
  // Closing the panel never changes the user's saved preferences.
  useEffect(() => {
    if (!settingsOpen) return undefined;
    const outside = event => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = event => {
      if (event.key === "Escape") {
        setSettingsOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [settingsOpen]);
  useEffect(() => {
    const syncPermission = () => setWebPermission(initialPermission());
    window.addEventListener("focus", syncPermission);
    return () => window.removeEventListener("focus", syncPermission);
  }, []);


  const setEnabled = value => {
    setEnabledState(value);
    try { writeOrderAlertPreference(window.localStorage, surface, value); } catch {}
  };

  const stopTitleAlert = () => {
    window.clearInterval(titleTimerRef.current);
    window.clearTimeout(titleResetTimerRef.current);
    titleTimerRef.current = null;
    titleResetTimerRef.current = null;
  };

  const flashTitle = count => {
    stopTitleAlert();
    const alertTitle = t(
      count > 1 ? "notifications.order.new_count" : "notifications.order.new",
      { count },
    );
    const original = document.title;
    let visible = true;

    document.title = alertTitle;
    titleTimerRef.current = window.setInterval(() => {
      document.title = visible ? original : alertTitle;
      visible = !visible;
    }, 900);

    titleResetTimerRef.current = window.setTimeout(() => {
      stopTitleAlert();
      document.title = original;
    }, 12000);
  };

  useEffect(() => {
    // AudioContext may be ready before native Thai speech is unlocked.
    // Keep listening for the first real staff gesture even if the chime
    // already works, so Kitchen and Cashier can use the native female voice.
    if (!enabled || (armed && voiceStatus.mode === "web")) return undefined;
    let active = true;
    const tryArm = speechGesture => {
      controllerRef.current.arm({ speechGesture }).then(ok => {
        if (active && ok) setArmed(true);
      }).catch(() => {});
    };
    const unlockFromInteraction = event => {
      // The single header bell only opens a popover; it does not
      // implicitly change permissions or replay any order sound.
      if (event?.target?.closest?.("#orderAlertButton")) return;
      tryArm(true);
    };

    if (!armed) tryArm(false);
    document.addEventListener("pointerdown", unlockFromInteraction, true);
    document.addEventListener("keydown", unlockFromInteraction, true);
    document.addEventListener("touchstart", unlockFromInteraction, { capture: true, passive: true });
    return () => {
      active = false;
      document.removeEventListener("pointerdown", unlockFromInteraction, true);
      document.removeEventListener("keydown", unlockFromInteraction, true);
      document.removeEventListener("touchstart", unlockFromInteraction, true);
    };
  }, [enabled, armed, voiceStatus.mode]);

  useEffect(() => {
    const ids = rows.map(order => String(order.id));

    if (!initializedRef.current) {
      initializedRef.current = true;
      seenRef.current = new Set(ids);
      return;
    }

    const newOrders = rows.filter(order => !seenRef.current.has(String(order.id)));
    ids.forEach(id => seenRef.current.add(id));

    if (!enabled || !newOrders.length) return;

    const incoming = t(
      newOrders.length > 1
        ? "notifications.order.incoming_count"
        : "notifications.order.incoming",
      { count: newOrders.length },
    );
    onToast?.(!armed ? `${incoming} • ${t("notifications.order.enable")}` : incoming);
    flashTitle(newOrders.length);

    // Like Superadmin, only newly arrived IDs after the initial baseline
    // produce a native notification. The user must have granted permission.
    if (browserOrderNotificationAvailable(window)) {
      const message = orderArrivalWebAlert(newOrders, surface);
      if (message) {
        try {
          const desktop = new window.Notification(message.title, {
            body: message.body, ...message.options,
          });
          desktop.onclick = () => {
            window.focus();
            if (window.location.pathname !== (surface === "kitchen" ? "/kitchen" : "/cashier")) {
              window.location.assign(surface === "kitchen" ? "/kitchen" : "/cashier");
            }
          };
        } catch (error) {
          console.warn("STAFF_WEB_NOTIFICATION_BLOCKED", error);
        }
      }
    }
    newOrders.forEach(order => {
      announcementChainRef.current = announcementChainRef.current
        .catch(() => {})
        .then(async () => {
          const result = await controllerRef.current.announce(order);
          if (result?.chimePlayed) setArmed(true);
          if (result?.chimePlayed && !result?.spoken) onToast?.(t("notifications.order.voice_failed"));
        });
    });
  }, [rows, enabled, armed, t, onToast]);

  useEffect(() => () => {
    stopTitleAlert();
    controllerRef.current?.cancel?.();
  }, []);

  const requestWebPermission = () => {
    if (!window.isSecureContext || !("Notification" in window)) {
      setWebPermission("unsupported");
      return null;
    }
    const current = window.Notification.permission;
    if (current !== "default") {
      setWebPermission(current);
      return null;
    }
    try {
      // Must be called synchronously inside a real user interaction.
      return window.Notification.requestPermission();
    } catch {
      setWebPermission("denied");
      return null;
    }
  };

  const armAndTest = async () => {
    // The test button plays audio only. Native notification permission is
    // requested by a separate, explicitly labeled button inside the panel.
    let ok = false;
    try {
      ok = await controllerRef.current.arm({ speechGesture: true });
    } catch {}
    if (enabled && ok) {
      setArmed(true);
      await controllerRef.current.playChime();
    } else if (enabled) {
      onToast?.(t("notifications.order.enable"));
    }
  };

  const toggle = () => {
    if (enabled) {
      controllerRef.current.cancel();
      setArmed(false);
      setEnabled(false);
      stopTitleAlert();
      onToast?.(t("notifications.order.disabled"));
      return;
    }
    setEnabled(true);
    // Only the chime is armed by turning sound on. Browser permission is
    // requested exclusively from the Web Alert action below.
    const soundRequest = controllerRef.current.arm({ speechGesture: true });
    void (async () => {
      let ok = false;
      try { ok = await soundRequest; } catch {}
      if (ok) {
        setArmed(true);
        await controllerRef.current.playChime();
      }
      onToast?.(t(ok ? "notifications.order.enabled" : "notifications.order.enable"));
    })();
  };

  const voiceLabel = t(
    !voiceStatus.chimeReady ? "notifications.order.voice_locked"
      : voiceStatus.speechReady
        ? (voiceStatus.mode === "web" ? "notifications.order.voice_web" : "notifications.order.voice_recorded")
        : "notifications.order.voice_checking",
  );
  const label = enabled ? "เปิดการแจ้งเตือน" : "ปิดการแจ้งเตือน";
  const webLabel = webPermission === "granted" ? "อนุญาต Web Alert แล้ว" :
    webPermission === "denied" ? "Chrome บล็อก Web Alert" :
    webPermission === "default" ? "ยังไม่อนุญาต Web Alert" :
    "Browser นี้ไม่รองรับ Web Alert";
  const webAllowed = enabled && webPermission === "granted";
  const menuID = "staffOrderAlertSettings-" + surface;

  return (
    <div className="order-alert-controls" ref={rootRef} data-staff-alert-surface={surface}>
      <button
        type="button"
        id="orderAlertButton"
        ref={triggerRef}
        className="staff-alert-button staff-alert-trigger"
        data-enabled={enabled ? "true" : "false"}
        data-armed={armed ? "true" : "false"}
        data-surface={surface}
        aria-expanded={settingsOpen}
        aria-haspopup="dialog"
        aria-controls={menuID}
        aria-label={"การแจ้งเตือน • " + label}
        title={"การแจ้งเตือน • " + label}
        onClick={() => setSettingsOpen(value => !value)}
      >
        <i className={"bi " + (enabled ? "bi-bell-fill" : "bi-bell-slash-fill")}
          aria-hidden="true" />
      </button>
      {settingsOpen ? <section id={menuID}
        className="staff-alert-popover" role="dialog"
        aria-label="ตั้งค่าการแจ้งเตือน">
        <div className="staff-alert-popover-heading">
          <div>
            <h2>การแจ้งเตือน</h2>
            <small>{surface === "kitchen" ? "หน้าครัว" : "หน้าแคชเชียร์"} • ออเดอร์ใหม่</small>
          </div>
          <button type="button" className="staff-alert-popover-close"
            onClick={() => { setSettingsOpen(false); triggerRef.current?.focus(); }}
            aria-label="ปิดเมนูแจ้งเตือน" title="ปิด">
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>
        <div className="staff-alert-popover-content">
          <div className="staff-alert-setting">
            <div className="staff-alert-setting-copy">
              <strong><i className={"bi " + (enabled ? "bi-volume-up-fill" : "bi-volume-mute-fill")}
                aria-hidden="true" /> เสียงแจ้งเตือน</strong>
              <small>{enabled ? (armed ? "เปิดเสียงแล้ว" :
                "เปิดเป็นค่าเริ่มต้น • คลิกหน้าเว็บหนึ่งครั้งเพื่อให้ Browser เล่นเสียง") :
                "ปิดเสียงและการแจ้งเตือนออเดอร์"}</small>
            </div>
            <button type="button" className="staff-alert-setting-button staff-alert-sound"
              data-enabled={enabled ? "true" : "false"}
              aria-pressed={enabled} onClick={toggle}>
              {enabled ? "เปิดอยู่" : "ปิดอยู่"}
            </button>
          </div>
          <div className="staff-alert-setting">
            <div className="staff-alert-setting-copy">
              <strong><i className={"bi " + (webAllowed ? "bi-bell-fill" :
                "bi-bell-slash-fill")} aria-hidden="true" /> Web Alert</strong>
              <small>{!enabled ? "ปิดอยู่พร้อมเสียงแจ้งเตือน" : webLabel}</small>
            </div>
            {enabled && webPermission === "default" ?
              <button type="button" className="staff-alert-setting-button staff-alert-web"
                onClick={() => {
                  const request = requestWebPermission();
                  if (request) void Promise.resolve(request).then(setWebPermission)
                    .catch(() => setWebPermission("denied"));
                }}>
                อนุญาต
              </button> :
              <span className={"staff-alert-permission " +
                (webAllowed ? "is-on" : "is-off")}>
                {webAllowed ? "พร้อม" : "ไม่พร้อม"}
              </span>}
          </div>
          {enabled && webPermission === "denied" ?
            <p className="staff-alert-web-help">
              Chrome บล็อกการแจ้งเตือน กรุณาเปิดสิทธิ์ Notifications ในการตั้งค่าเว็บไซต์
            </p> : null}
          {enabled && webPermission === "unsupported" ?
            <p className="staff-alert-web-help">
              Browser นี้ไม่รองรับ Desktop Notification หรือไม่ได้เปิดใน Secure Context
            </p> : null}
          <button type="button" className="staff-alert-test-action"
            disabled={!enabled}
            onClick={() => void armAndTest()}>
            <i className="bi bi-volume-up" aria-hidden="true" />
            ทดสอบเสียง
          </button>
          <small className="staff-alert-footnote">
            แจ้งเตือนเฉพาะออเดอร์ที่เข้ามาใหม่หลังเปิดหน้า ไม่เล่นซ้ำจากออเดอร์เดิม
          </small>
          <span className="staff-alert-sr-only" role="status">
            {label} • {webLabel} • {voiceLabel}
          </span>
        </div>
      </section> : null}
    </div>
  );
}
