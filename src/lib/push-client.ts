import { platformOf, type DeviceSetup, type PushState } from "@/lib/device-status";

/*
 * This device in the browser: Web Push (the account page and the rep home prompt share it), the install prompt, and the
 * daily report of the device's setup to the server (user_devices, read by the owner on «المناديب»).
 */

function keyBytes(base64url: string) {
  const b64 = (base64url + "=".repeat((4 - base64url.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}
function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}
async function pushKey(): Promise<Uint8Array | null> {
  const r = await fetch("/api/push/key", { cache: "no-store" }).catch(() => null);
  const j = await r?.json().catch(() => null);
  return r?.ok && typeof j?.publicKey === "string" ? keyBytes(j.publicKey) : null;
}
const saveSub = (sub: PushSubscription) => fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
/** The service worker's registration; null when it is not up within a few seconds (blocked, or the first load is still registering it). */
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise<null>(r => setTimeout(() => r(null), 4000))]);

export const currentPlatform = () => platformOf(navigator.userAgent, navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
/** Opened from the home-screen icon (Android/desktop display-mode, or iPhone's navigator.standalone), not in a browser tab. */
export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/**
 * Notifications on this device. With `verify`, a subscription made with an older server key is dropped (it no longer
 * works) and a valid one is saved again, so the server has it.
 */
export async function readPush(verify = false): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await swReady();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub || Notification.permission !== "granted") return "off";
  if (!verify) return "on";
  const key = await pushKey();
  if (key && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe().catch(() => false); return "off"; }
  await saveSub(sub).catch(() => null);
  return "on";
}

/** Asks for permission and subscribes this device; the text is for the person. */
export async function enablePush(): Promise<{ state: PushState; ok: boolean; text: string }> {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return { state: perm === "denied" ? "denied" : "off", ok: false, text: "لم يُمنح إذن الإشعارات" };
    const key = await pushKey();
    if (!key) return { state: "off", ok: false, text: "تعذّر تفعيل الإشعارات، حاول لاحقًا" };
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (old && !sameKey(old.options.applicationServerKey, key)) await old.unsubscribe().catch(() => false);
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
    const r = await saveSub(sub);
    if (!r.ok) { await sub.unsubscribe().catch(() => false); return { state: "off", ok: false, text: "تعذّر حفظ الاشتراك على الخادم" }; }
    void reportDevice(true);
    return { state: "on", ok: true, text: "تم تفعيل الإشعارات على هذا الجهاز" };
  } catch { return { state: "off", ok: false, text: "تعذّر تفعيل الإشعارات على هذا الجهاز" }; }
}

export async function disablePush() {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) {
    await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => null);
    await sub.unsubscribe().catch(() => false);
  }
  void reportDevice(true);
}

/* ───── install (Android/desktop Chrome hands out the prompt once per page load; iPhone has none) ───── */

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
let installEvent: InstallEvent | null = null;

/** Keeps the browser's install prompt for the rep home's «ثبّت» (mounted once, app-wide). */
export function captureInstall() {
  const offer = (e: Event) => { e.preventDefault(); installEvent = e as InstallEvent; };
  const done = () => { installEvent = null; void reportDevice(true); };
  window.addEventListener("beforeinstallprompt", offer);
  window.addEventListener("appinstalled", done);
  return () => { window.removeEventListener("beforeinstallprompt", offer); window.removeEventListener("appinstalled", done); };
}
export const canInstall = () => !!installEvent;
/** Shows the browser's install dialog; true when the person accepted. */
export async function promptInstall(): Promise<boolean> {
  const e = installEvent;
  if (!e) return false;
  installEvent = null;
  await e.prompt();
  return (await e.userChoice).outcome === "accepted";
}

/* ───── the daily report ───── */

const DEVICE_KEY = "es-device-id", SENT_KEY = "es-device-sent";
function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

/** This device's setup, as the rep home prompt and the report read it. */
export async function deviceSetup(verifyPush = false): Promise<DeviceSetup> {
  return { platform: currentPlatform(), installed: isStandalone(), push: await readPush(verifyPush).catch(() => "unsupported" as const) };
}

/**
 * Tells the server how this device is set up: at most once a day, or at once when the setup changed or `force` is set.
 * Only then is the push subscription verified and re-saved, so the server keeps it; an unchanged load costs no request.
 */
export async function reportDevice(force = false) {
  try {
    const today = new Date().toISOString().slice(0, 10), markOf = (d: DeviceSetup) => `${today}|${d.platform}|${d.installed}|${d.push}`;
    if (!force && localStorage.getItem(SENT_KEY) === markOf(await deviceSetup())) return;
    const d = await deviceSetup(true), mark = markOf(d);
    const r = await fetch("/api/my/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device: deviceId(), ...d }) });
    if (r.ok) localStorage.setItem(SENT_KEY, mark);
  } catch { /* storage blocked or offline: the next load tries again */ }
}
