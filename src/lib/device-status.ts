import { days } from "@/lib/owner-alerts-core";

/*
 * The device setup rules (pure, no db import): what a phone reports about itself, the step left on it (the rep home's
 * «مطلوب منك» row) and the owner's one-line status per rep. Recorded by lib/push-client.reportDevice, kept in user_devices.
 */

export type Platform = "ios" | "android" | "desktop";
/** on: permission granted and a subscription saved · off: not asked yet or switched off · denied: blocked · unsupported: no Web Push here. */
export type PushState = "on" | "off" | "denied" | "unsupported";
export type DeviceSetup = { platform: Platform; installed: boolean; push: PushState };

export const PLATFORMS: readonly Platform[] = ["ios", "android", "desktop"];
export const PUSH_STATES: readonly PushState[] = ["on", "off", "denied", "unsupported"];

/** iPhone/iPad (an iPad asks for the desktop site and reports itself as a Mac with a touch screen), Android, or anything else. */
export function platformOf(ua: string, touchMac = false): Platform {
  if (/iPhone|iPad|iPod/i.test(ua) || touchMac) return "ios";
  return /Android/i.test(ua) ? "android" : "desktop";
}

/**
 * The next step on this device, one at a time: install the app on a phone (on iPhone, Web Push exists only in the installed
 * app), then allow notifications if they are blocked, then turn them on. An installed iPhone app without Web Push runs on
 * iOS older than 16.4. Nothing is asked of a computer beyond the notifications.
 */
export type SetupStep = "install" | "denied" | "enable" | "update-ios";
export function setupStep(d: DeviceSetup): SetupStep | null {
  if (d.platform !== "desktop" && !d.installed) return "install";
  if (d.push === "denied") return "denied";
  if (d.push === "off") return "enable";
  if (d.push === "unsupported" && d.platform === "ios") return "update-ios";
  return null;
}

/** The «مطلوب منك» row of each step: its label and its button. */
export const STEP_TEXT: Record<SetupStep, { label: string; cta: string }> = {
  install: { label: "ثبّت الميدان على جهازك", cta: "ثبّت" },
  enable: { label: "فعّل الإشعارات على هذا الجهاز", cta: "فعّل" },
  denied: { label: "الإشعارات محظورة على هذا الجهاز", cta: "طريقة السماح" },
  "update-ios": { label: "حدّث الجهاز لتصلك الإشعارات", cta: "الطريقة" },
};

/** How to install, per phone; shown in the rep home sheet and in «دليل المندوب». */
export const INSTALL_STEPS: Record<Exclude<Platform, "desktop">, string[]> = {
  ios: ["افتح الموقع في Safari واضغط زر المشاركة أسفل الشاشة", "اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة»", "افتح التطبيق من أيقونة eliteSkin على الشاشة الرئيسية، ثم فعّل الإشعارات منه"],
  android: ["افتح الموقع في Chrome واضغط قائمة ⋮ أعلى الشاشة", "اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»", "افتح التطبيق من أيقونة eliteSkin، ثم فعّل الإشعارات منه"],
};
/** How to allow blocked notifications again, per platform. */
export const UNBLOCK_STEPS: Record<Platform, string[]> = {
  ios: ["افتح «الإعدادات» في الجهاز (iPad أو iPhone) ثم «الإشعارات»", "اختر eliteSkin وفعّل «السماح بالإشعارات»", "عد إلى التطبيق"],
  android: ["اضغط مطولًا على أيقونة eliteSkin ثم «معلومات التطبيق»", "اختر «الإشعارات» وفعّلها", "عد إلى التطبيق"],
  desktop: ["اضغط رمز القفل بجوار عنوان الموقع في المتصفح", "اجعل «الإشعارات» على «سماح»", "أعد تحميل الصفحة"],
};
export const UPDATE_IOS_STEPS = ["افتح «الإعدادات» ثم «عام» ثم «تحديث البرنامج»", "ثبّت iOS 16.4 أو أحدث", "افتح التطبيق من أيقونة eliteSkin وفعّل الإشعارات"];

/* ───── the owner's view ───── */

/** A rep not seen on any device for this many days shows «لم يُرَ منذ …» whatever his setup. */
export const STALE_DAYS = 7;
export type DeviceRow = DeviceSetup & { last_seen: string };
export type SetupStatus = { key: "ready" | "push-off" | "browser" | "stale" | "none"; label: string; tone: "ok" | "warn" | "bad" | "mute"; sub: string | null };

const PLATFORM_AR: Record<Platform, string> = { ios: "iPhone", android: "Android", desktop: "حاسوب" };
const ago = (n: number) => n <= 0 ? "اليوم" : n === 1 ? "أمس" : `قبل ${days(n)}`;
const ageDays = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000));

/**
 * One rep's status from his devices: not seen for STALE_DAYS → «لم يُرَ منذ …»; otherwise judged on the devices seen in that
 * window, his phones when he has any: the installed app with notifications on → ready; the installed app without them →
 * «الإشعارات متوقفة»; only a browser tab → «من المتصفح». `sub` names the device judged and when it was last seen.
 */
export function setupStatus(rows: DeviceRow[], now = Date.now()): SetupStatus {
  if (!rows.length) return { key: "none", label: "لم يُسجَّل جهاز بعد", tone: "mute", sub: null };
  const sorted = [...rows].sort((a, b) => b.last_seen.localeCompare(a.last_seen));
  const last = ageDays(sorted[0].last_seen, now);
  if (last >= STALE_DAYS) return { key: "stale", label: `لم يُرَ منذ ${days(last)}`, tone: "bad", sub: PLATFORM_AR[sorted[0].platform] };
  const recent = sorted.filter(r => ageDays(r.last_seen, now) < STALE_DAYS), phones = recent.filter(r => r.platform !== "desktop");
  const pool = phones.length ? phones : recent;
  const sub = (r: DeviceRow) => `${PLATFORM_AR[r.platform]} · ${ago(ageDays(r.last_seen, now))}`;
  const ready = pool.find(r => r.installed && r.push === "on");
  if (ready) return { key: "ready", label: "التطبيق مثبّت · الإشعارات مفعّلة", tone: "ok", sub: sub(ready) };
  const app = pool.find(r => r.installed);
  if (app) return { key: "push-off", label: "الإشعارات متوقفة", tone: "warn", sub: sub(app) };
  return { key: "browser", label: "من المتصفح", tone: "warn", sub: sub(pool[0]) };
}
