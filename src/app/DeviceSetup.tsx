"use client";
import { useCallback, useEffect, useState } from "react";
import Sheet, { btnPrimary } from "@/components/Sheet";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { TONE } from "@/components/ui";
import { INSTALL_STEPS, UNBLOCK_STEPS, UPDATE_IOS_STEPS, setupStep, type DeviceSetup as Setup, type SetupStep } from "@/lib/device-status";
import { deviceNeed } from "@/lib/rep-home";
import { canInstall, deviceSetup, enablePush, promptInstall, reportDevice } from "@/lib/push-client";

/** Numbered steps (the rep home sheet and «دليل المندوب»). */
export function Steps({ steps, icons }: { steps: string[]; icons?: (string | null)[] }) {
  return <ol className="space-y-2.5">{steps.map((s, i) => <li key={s} className="flex items-start gap-3 text-[14px] leading-6 text-[var(--ink)]">
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[13px] font-semibold tabular-nums text-[var(--accent-text)]">{i + 1}</span>
    <span className="min-w-0 flex-1 pt-0.5">{s}{icons?.[i] && <Icon name={icons[i]!} size={16} className="ms-1.5 inline-block align-[-3px] text-[var(--accent-text)]" />}</span></li>)}</ol>;
}

const TITLE: Record<SetupStep, string> = { install: "تثبيت الميدان على جهازك", enable: "تفعيل الإشعارات", denied: "السماح بالإشعارات", "update-ios": "تحديث iPhone" };

/**
 * The rep home's device row: what is left to set up on the phone in hand (lib/device-status.setupStep) as a «مطلوب منك»
 * item, and what its button does: the browser's install dialog when Chrome offered one, «فعّل» through the account page's
 * push flow (lib/push-client), otherwise a sheet with the steps for this phone. Re-checked when the rep comes back to the app.
 */
export function useDeviceSetup() {
  const toast = useToast();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [sheet, setSheet] = useState<SetupStep | null>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(() => { void deviceSetup().then(setSetup, () => undefined); }, []);
  useEffect(() => {
    check();
    const back = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [check]);
  const step = setup ? setupStep(setup) : null;

  async function run() {
    if (!step || !setup) return;
    if (step === "install" && canInstall()) {
      if (await promptInstall()) toast("ثُبّت التطبيق — افتحه من أيقونة eliteSkin وفعّل الإشعارات منه", "success");
      return;
    }
    if (step !== "enable") { setSheet(step); return; }
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    toast(r.text, r.ok ? "success" : "error");
    if (r.ok) check(); else if (r.state === "denied") { check(); setSheet("denied"); }
  }
  const close = () => { setSheet(null); check(); void reportDevice(); };
  const phone = setup?.platform === "desktop" ? "android" : setup?.platform ?? "android";
  const body = sheet === "install" ? <>
      <Steps steps={INSTALL_STEPS[phone]} icons={phone === "ios" ? ["share", "add-home", null] : undefined} />
      {phone === "ios" && <p className={`mt-4 rounded-2xl p-3 text-[13px] leading-6 ${TONE.warn}`}>على iPad و iPhone لا تصل الإشعارات إلا من التطبيق المثبّت على الشاشة الرئيسية، ولا تصل من Safari.</p>}
    </>
    : sheet === "denied" && setup ? <><p className="mb-3 text-[13.5px] leading-6 text-[var(--ink-soft)]">رُفض إذن الإشعارات على هذا الجهاز، ولا يمكن طلبه مرة أخرى من داخل التطبيق. اسمح بها من الإعدادات:</p><Steps steps={UNBLOCK_STEPS[setup.platform]} /></>
    : sheet === "update-ios" ? <><p className="mb-3 text-[13.5px] leading-6 text-[var(--ink-soft)]">إشعارات التطبيق تتطلب iOS 16.4 أو أحدث.</p><Steps steps={UPDATE_IOS_STEPS} /></>
    : null;

  return {
    need: deviceNeed(step),
    busy,
    run: () => void run(),
    sheet: sheet && <Sheet title={TITLE[sheet]} onClose={close} footer={<button type="button" onClick={close} className={`${btnPrimary} flex-1`}>تم</button>}>{body}</Sheet>,
  };
}
