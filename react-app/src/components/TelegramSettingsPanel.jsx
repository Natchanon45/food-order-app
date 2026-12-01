import { DynamicField } from "@/components/DynamicField";
import "@/ui/telegram-dynamic.css";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/firebase/client";

function showAppToast(message, type = "success") {
  const el = document.createElement("div");
  el.className = `app-toast ${type === "error" ? "error" : "success"}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.textContent = String(message || "");
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  window.setTimeout(() => {
    el.classList.remove("show");
    window.setTimeout(() => el.remove(), 250);
  }, 3200);
}

const platformChannels = [
  { purpose: "superadmin_slip_manual", title: "Superadmin • แจ้งสลิปการชำระเงิน",
    detail: "แจ้งทุกผลการตรวจสลิปค่าบริการ ส่วนแบ่ง Delivery และเติมเครดิต Lalamove รวมถึงกรณีรอตรวจด้วยคน" },
];
const tenantChannels = [
  { purpose: "admin_store", title: "Admin ร้านค้า • แจ้งเตือนการเงินและ COD",
    detail: "แจ้ง Admin ร้านนี้ทุกผลตรวจสลิปที่ส่งถึง Superadmin (เติมเครดิต ค่าบริการ ส่วนแบ่ง Delivery) และแจ้งคำขอ COD ตามร้าน โดยไม่ส่งลิงก์ที่ต้องใช้สิทธิ์ Superadmin" },
  { purpose: "cashier_delivery", title: "แคชเชียร์ • ออร์เดอร์ Delivery ใหม่",
    detail: "แจ้งแคชเชียร์พร้อมลิงก์เปิดหน้าจัดการออร์เดอร์และรหัสรายการ" },
  { purpose: "kitchen_delivery", title: "ครัว • ออร์เดอร์ Delivery ใหม่",
    detail: "แจ้งครัวพร้อมลิงก์เปิดคิวอาหารและรหัสออร์เดอร์" },
];
const emptyChannel = purpose => ({
  purpose, chatId: "", botToken: "", enabled: false,
  tokenConfigured: false, tokenMasked: "", clearToken: false,
  savedChatId: "", savedEnabled: false,
});
const errorLabel = error => {
  const code = String(error?.message || "");
  if (code === "TELEGRAM_CREDENTIALS_REQUIRED") return "ต้องกรอก Chat ID และ Token ก่อนเปิดใช้งาน";
  if (code === "TELEGRAM_CREDENTIALS_INVALID") return "Bot Token หรือ Chat ID ไม่ถูกต้อง";
  if (code === "TELEGRAM_TEST_SEND_FAILED") return "Telegram ส่งข้อความไม่สำเร็จ กรุณาตรวจสอบ Bot และ Chat ID";
  if (code === "TELEGRAM_CHANNEL_NOT_READY") return "ช่องทางนี้ยังไม่พร้อมส่ง กรุณาบันทึก Bot Token และ Chat ID ก่อน";
  if (code === "TELEGRAM_SETTINGS_SAVE_UNCONFIRMED") return "ยังไม่สามารถยืนยันผลการบันทึกได้";
  if (code === "TELEGRAM_SETTINGS_SAVE_FAILED") return "ไม่สามารถบันทึกข้อมูล Telegram ได้";
  if (code === "TELEGRAM_SETTINGS_UNAVAILABLE") return "ฐานข้อมูลการแจ้งเตือนยังไม่พร้อม กรุณาตรวจสอบ Migration";
  return "เกิดข้อผิดพลาดในการตั้งค่า โปรดตรวจสอบการเชื่อมต่อแล้วลองใหม่อีกครั้ง";
};
async function request(endpoint, options) {
  const platform=endpoint.startsWith("/api/platform/telegram");
  if(!platform&&!endpoint.startsWith("/api/tenant/telegram"))
    throw new Error("TELEGRAM_SETTINGS_UNAVAILABLE");
  const method = String(options?.method || "GET").toUpperCase();
  const name=method==="GET"?(platform?"getPlatformTelegramSettings":"getTenantTelegramSettings")
    :endpoint.endsWith("/test")?(platform?"testPlatformTelegramSettings":"testTenantTelegramSettings")
    :(platform?"savePlatformTelegramSettings":"saveTenantTelegramSettings");
  const payload = options?.body ? JSON.parse(options.body) : {};
  try {
    const response = await httpsCallable(functions, name)(payload);
    const result = response?.data;
    if (!result?.ok) throw new Error("TELEGRAM_SETTINGS_UNAVAILABLE");
    return result;
  } catch (error) {
    if (error?.code === "functions/failed-precondition") {
      const typed = String(error?.details?.code || error?.message || "");
      if (typed.includes("TELEGRAM_")) {
        const e=new Error(typed.match(/TELEGRAM_[A-Z_]+/)?.[0] || "TELEGRAM_SETTINGS_UNAVAILABLE");
        e.code=error.code;throw e;
      }
    }
    throw error;
  }
}
function TelegramChannel({ definition, channel, onChange, onSave, onTest, saving, testing }) {
  const id = "telegram-" + definition.purpose;
  // The test endpoint uses SERVER-PERSISTED credentials, not unsaved edits.
  // Disable Test until the current Chat ID / enabled state has been saved.
  const configured = channel.tokenConfigured && Boolean(channel.chatId) &&
    channel.chatId.trim() === channel.savedChatId &&
    channel.enabled === channel.savedEnabled;
  const needToken = channel.enabled && !channel.tokenConfigured && !channel.clearToken;
  return (
    <fieldset className="lukkaja-telegram-channel" data-telegram-channel={definition.purpose} disabled={saving || testing}>
      <legend>{definition.title}</legend>
      <p>{definition.detail}</p>
      {/* Use the SOURCE-wide FormValidationUi instead of panel-local errors.
          The shared validator scans this form and renders its standard feedback. */}
      <form className="lukkaja-telegram-form" onSubmit={event => {event.preventDefault(); onSave();}}>
        <label className="lukkaja-telegram-checkbox">
          <input type="checkbox" checked={channel.enabled} onChange={event => onChange({ enabled: event.target.checked })} />
          <span>เปิดรับการแจ้งเตือนช่องทางนี้</span>
        </label>
        <div className="lukkaja-telegram-input-grid">
          <DynamicField id={id+"-token"} label="Telegram Bot Token" value={channel.botToken}
            className="lukkaja-telegram-dynamic-field"
            description={channel.tokenConfigured
              ? "ตั้งค่า Token แล้ว • ว่างไว้เพื่อใช้ค่าเดิม (Token เก็บแบบเข้ารหัสและไม่ส่งค่ากลับ Browser)"
              : "กรอก Token จาก @BotFather • ค่าจะถูกเข้ารหัสและไม่ส่งกลับมาที่ Browser"}>
            <input id={id+"-token"} type="password" autoComplete="new-password" spellCheck="false"
              value={channel.botToken}
              onChange={event => onChange({ botToken: event.target.value, clearToken: false })}
              maxLength={160} required={needToken}
              pattern="[0-9]{7,20}:(?:[a-zA-Z0-9_]|-){30,120}"
              title="Bot Token ต้องเป็นรหัสตัวเลข ตามด้วย : และรหัสที่ได้รับจาก @BotFather" />
          </DynamicField>
          <DynamicField id={id+"-chat"} label="Chat ID" value={channel.chatId}
            className="lukkaja-telegram-dynamic-field"
            description="ระบุ Chat ID เช่น -100xxxxxxxxxx หรือเลขแชทส่วนตัว • Bot ต้องอยู่ในแชทและมีสิทธิ์ส่งข้อความ">
            <input id={id+"-chat"} type="text" inputMode="text"
              value={channel.chatId}
              onChange={event => onChange({ chatId: event.target.value })}
              maxLength={80} required={channel.enabled}
              pattern="-?[0-9]{5,20}"
              title="Chat ID ต้องเป็นตัวเลข 5–20 หลัก และอาจขึ้นต้นด้วยเครื่องหมายลบ" />
          </DynamicField>
        </div>
        {channel.tokenConfigured ? (
          <label className="lukkaja-telegram-clear">
            <input type="checkbox" checked={channel.clearToken}
              onChange={event => onChange({clearToken: event.target.checked, botToken:"", enabled: event.target.checked ? false : channel.enabled})} />
            ลบ Bot Token ที่บันทึกไว้ (ปิดช่องทางนี้)
          </label>
        ) : null}
        <div className="lukkaja-telegram-actions">
          <button type="submit" className="btn btn-primary" disabled={saving || testing}>
            <i className="bi bi-floppy" aria-hidden="true"></i>{saving ? "กำลังบันทึก..." : "บันทึกช่องทาง"}
          </button>
          <button type="button" className="btn" onClick={onTest}
            disabled={!configured || !channel.enabled || Boolean(channel.botToken) || channel.clearToken || saving || testing}>
            <i className="bi bi-send" aria-hidden="true"></i>{testing ? "กำลังส่ง..." : "ส่งข้อความทดสอบ"}
          </button>
        </div>
      </form>
    </fieldset>
  );
}
function parseInitialTelegram(definitions, initialLoad) {
  if (!initialLoad?.loaded) return null;
  if (initialLoad.error) {
    return {
      channels: Object.fromEntries(definitions.map(def => [def.purpose, emptyChannel(def.purpose)])),
      status: "error",
      loadError: errorLabel(initialLoad.error),
      activeCount: null,
    };
  }
  const data = initialLoad.data;
  if (data?.ok !== true || data.storageReady !== true || !Array.isArray(data.channels)) {
    return {
      channels: Object.fromEntries(definitions.map(def => [def.purpose, emptyChannel(def.purpose)])),
      status: "error",
      loadError: errorLabel(new Error("TELEGRAM_SETTINGS_UNAVAILABLE")),
      activeCount: null,
    };
  }
  const items = Object.fromEntries(definitions.map(def => {
    const saved = data.channels.find(item => item.purpose === def.purpose) || {};
    return [def.purpose, {
      ...emptyChannel(def.purpose), ...saved,
      botToken: "", clearToken: false,
      savedChatId: String(saved.chatId || ""),
      savedEnabled: Boolean(saved.enabled),
    }];
  }));
  const activeCount = definitions.filter(def => items[def.purpose]?.enabled &&
    items[def.purpose]?.tokenConfigured && items[def.purpose]?.chatId).length;
  return { channels: items, status: "ready", loadError: "", activeCount };
}
export function TelegramSettingsPanel({ scope = "tenant", onActiveCountChange, hideHeading = false, reloadPortalId = "", initialLoad = null }) {
  const definitions = scope === "platform" ? platformChannels : tenantChannels;
  const endpoint = scope === "platform" ? "/api/platform/telegram" : "/api/tenant/telegram";
  const initialState = parseInitialTelegram(definitions, initialLoad);
  const [channels, setChannels] = useState(() => initialState
    ? initialState.channels
    : Object.fromEntries(definitions.map(def => [def.purpose, emptyChannel(def.purpose)])));
  const [status, setStatus] = useState(() => initialState ? initialState.status : "loading");
  const [loadError, setLoadError] = useState(() => initialState ? initialState.loadError : "");
  const [busy, setBusy] = useState("");
  const [testBusy, setTestBusy] = useState("");
  const [writeUncertain, setWriteUncertain] = useState(false);
  const [reloadTarget, setReloadTarget] = useState(null);
  useEffect(() => {
    setReloadTarget(reloadPortalId ? document.getElementById(reloadPortalId) : null);
  }, [reloadPortalId]);

  const load = useCallback(async () => {
    setStatus("loading");
    setLoadError("");
    try {
      const data = await request(endpoint);
      if (data.storageReady !== true || !Array.isArray(data.channels)) throw Error("TELEGRAM_SETTINGS_UNAVAILABLE");
      const items = Object.fromEntries(definitions.map(def => {
        const saved = data.channels.find(item => item.purpose === def.purpose) || {};
        return [def.purpose, {
          ...emptyChannel(def.purpose), ...saved,
          botToken: "", clearToken: false,
          savedChatId: String(saved.chatId || ""),
          savedEnabled: Boolean(saved.enabled),
        }];
      }));
      setChannels(items);
      onActiveCountChange?.(definitions.filter(def => items[def.purpose]?.enabled &&
        items[def.purpose]?.tokenConfigured && items[def.purpose]?.chatId).length);
      setStatus("ready");
      setWriteUncertain(false);
    } catch (error) {
      const message = errorLabel(error);
      setStatus("error"); setLoadError(message);
      showAppToast(message, "error");
    }
  }, [endpoint, scope]);
  useEffect(() => {
    if (initialLoad?.loaded) {
      if (initialState?.activeCount !== null && initialState?.activeCount !== undefined) {
        onActiveCountChange?.(initialState.activeCount);
      }
      return;
    }
    void load();
  }, [initialLoad?.loaded, load]);
  const patch = (purpose, value) => setChannels(current => ({
    ...current, [purpose]: {...current[purpose], ...value},
  }));
  const save = async purpose => {
    const current = channels[purpose];
    if (!current || writeUncertain || busy || testBusy) return;
    // Required / pattern / length checks are owned by FormValidationUi,
    // which intercepts this channel form's submit before this callback.
    setBusy(purpose);
    try {
      const data = await request(endpoint, {
        method:"PUT", body:JSON.stringify({
          purpose, chatId:current.chatId.trim(), botToken:current.botToken.trim(),
          clearToken:current.clearToken, enabled:current.enabled,
          ...(scope==="tenant"?{expectedRevision:current.revision||"0"}:{}),
        }),
      });
      if (!data?.item || data.item.purpose !== purpose) throw Error("TELEGRAM_SETTINGS_SAVE_UNCONFIRMED");
      const next={...channels, [purpose]:{...emptyChannel(purpose),...data.item,
        savedChatId: String(data.item.chatId || ""),
        savedEnabled: Boolean(data.item.enabled)}};
      setChannels(next);
      onActiveCountChange?.(definitions.filter(def => next[def.purpose]?.savedEnabled &&
        next[def.purpose]?.tokenConfigured && next[def.purpose]?.savedChatId).length);
      showAppToast("บันทึกการตั้งค่า Telegram สำเร็จ");
    } catch (error) {
      // A definite validation rejection is safe to correct and submit again.
      // Network/server/ambiguous acknowledgement remains locked until reload,
      // preventing accidental duplicate sensitive writes.
      const definiteRejection = error?.status === 422 || error?.status === 400 ||
        error?.code === "functions/invalid-argument" || error?.code === "functions/failed-precondition";
      if (!definiteRejection) setWriteUncertain(true);
      showAppToast(errorLabel(error) + (definiteRejection ? "" : " • โปรดโหลดข้อมูลใหม่ก่อนบันทึกซ้ำ"), "error");
    } finally { setBusy(""); }
  };
  const test = async purpose => {
    if (busy || testBusy || writeUncertain) return;
    setTestBusy(purpose);
    try {
      const data = await request(endpoint + "/test", {
        method:"POST", body:JSON.stringify({purpose}),
      });
      if (data.sent !== true) throw Error("TELEGRAM_TEST_SEND_FAILED");
      showAppToast("ส่งข้อความทดสอบแล้ว กรุณาตรวจสอบใน Telegram");
    } catch (error) {
      showAppToast(errorLabel(error), "error");
    } finally {setTestBusy("");}
  };
  return (
    <section className="lukkaja-telegram-panel" data-telegram-settings={scope}>
      {(!hideHeading || !reloadPortalId) ? (
        <div className={hideHeading ? "lukkaja-telegram-toolbar" : "lukkaja-telegram-heading"}>
          {!hideHeading ? <>
            <div className="lukkaja-telegram-icon"><i className="bi bi-telegram" aria-hidden="true"></i></div>
            <div>
              <h2>การแจ้งเตือนผ่าน Telegram</h2>
              <p>แจ้งเตือนผ่าน Bot ชั่วคราว พร้อมปุ่มเปิดรายการใน PENGUIN</p>
            </div>
          </> : null}
          <button className="btn btn-sm" type="button" onClick={() => void load()}
            disabled={Boolean(busy) || Boolean(testBusy)}>
            <i className="bi bi-arrow-clockwise" aria-hidden="true"></i>โหลดใหม่
          </button>
        </div>
      ) : null}
      {reloadTarget ? createPortal(
        <button className="btn btn-sm platform-telegram-header-reload" type="button"
          aria-label="โหลดใหม่" title="โหลดใหม่" onClick={() => void load()}
          disabled={Boolean(busy) || Boolean(testBusy)}>
          <i className="bi bi-arrow-clockwise" aria-hidden="true"></i>
          <span className="platform-telegram-header-reload-label">โหลดใหม่</span>
        </button>, reloadTarget
      ) : null}
      <div className="lukkaja-telegram-info">
        สร้าง Bot ผ่าน <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a>
        {" "}เพิ่ม Bot ลงในแชทหรือกลุ่มที่ต้องการ แล้วนำ Token และ Chat ID มากรอก
        <span> ระบบจะส่งเฉพาะข้อมูลสรุปและลิงก์ ไม่ส่งภาพสลิปหรือข้อมูลส่วนตัวผ่าน Telegram</span>
      </div>
      {status==="loading"?<p role="status">กำลังโหลดการตั้งค่า Telegram...</p>:null}
      {status==="error"?<p role="alert" className="lukkaja-telegram-message error">{loadError}</p>:null}
      {status==="ready" && definitions.map(def => (
        <TelegramChannel key={def.purpose} definition={def} channel={channels[def.purpose]}
          onChange={value => patch(def.purpose,value)}
          onSave={() => {if (!writeUncertain) void save(def.purpose);}}
          onTest={() => void test(def.purpose)}
          saving={busy===def.purpose || writeUncertain}
          testing={testBusy===def.purpose} />
      ))}
      {writeUncertain?<p role="alert" className="lukkaja-telegram-message error">ผลการบันทึกไม่ชัดเจน เพื่อป้องกันการส่งซ้ำกรุณากดโหลดใหม่ก่อน</p>:null}
    </section>
  );
}
