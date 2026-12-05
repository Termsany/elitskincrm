"use client";
import { useEffect, useState } from "react";
import { Head, FIELD, LABEL, Pill, TONE } from "@/components/ui";
import { ThemeToggle } from "@/components/ThemeToggle";

type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";
const PUSH_LABEL: Record<PushState, string> = { loading: "…", unsupported: "غير مدعوم", "ios-install": "غير مدعوم", denied: "غير مفعّلة", off: "غير مفعّلة", on: "مفعّلة على هذا الجهاز" };

/** Result line under a form (ok / error). */
const Note = ({ m }: { m: { ok: boolean; text: string } }) => <div role="status" className={`mt-3 rounded-2xl p-3 text-sm ${m.ok ? TONE.ok : TONE.bad}`}>{m.text}</div>;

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

/** Phone notifications (Web Push) for this device. */
function PushCard() {
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { if (live) setState(ios && !standalone ? "ios-install" : "unsupported"); return; }
      if (Notification.permission === "denied") { if (live) setState("denied"); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub || Notification.permission !== "granted") { if (live) setState("off"); return; }
      // a subscription made with an older server key no longer works: drop it so it can be enabled again
      const key = await pushKey();
      if (key && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe().catch(() => false); if (live) setState("off"); return; }
      await saveSub(sub).catch(() => null);
      if (live) setState("on");
    })().catch(() => { if (live) setState("unsupported"); });
    return () => { live = false; };
  }, []);
  async function enable() {
    setBusy(true); setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState(perm === "denied" ? "denied" : "off"); setMsg({ ok: false, text: "لم يُمنح إذن الإشعارات" }); return; }
      const key = await pushKey();
      if (!key) { setMsg({ ok: false, text: "تعذّر تفعيل الإشعارات، حاول لاحقًا" }); return; }
      const reg = await navigator.serviceWorker.ready;
      const old = await reg.pushManager.getSubscription();
      if (old && !sameKey(old.options.applicationServerKey, key)) await old.unsubscribe().catch(() => false);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
      const r = await saveSub(sub);
      if (!r.ok) { await sub.unsubscribe().catch(() => false); setMsg({ ok: false, text: "تعذّر حفظ الاشتراك على الخادم" }); return; }
      setState("on"); setMsg({ ok: true, text: "تم تفعيل الإشعارات على هذا الجهاز" });
    } catch { setMsg({ ok: false, text: "تعذّر تفعيل الإشعارات على هذا الجهاز" }); }
    finally { setBusy(false); }
  }
  async function disable() {
    setBusy(true); setMsg(null);
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => null);
        await sub.unsubscribe().catch(() => false);
      }
      setState("off"); setMsg({ ok: true, text: "تم إيقاف الإشعارات على هذا الجهاز" });
    } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true); setMsg(null);
    const r = await fetch("/api/push/test", { method: "POST" }).catch(() => null);
    const j = await r?.json().catch(() => null);
    setBusy(false);
    setMsg(r?.ok ? { ok: true, text: "تم إرسال إشعار تجريبي" } : { ok: false, text: j?.error || "تعذّر إرسال الإشعار التجريبي" });
  }
  return (
    <section className="es-card">
      <Head className="mb-3" title="إشعارات الجوال"><Pill tone={state === "on" ? "ok" : "mute"}>{PUSH_LABEL[state]}</Pill></Head>
      {state === "ios-install" && <div className="text-xs text-[var(--muted)]">على iPhone: أضف التطبيق إلى الشاشة الرئيسية أولًا من زر المشاركة</div>}
      {state === "denied" && <div className="text-xs text-[var(--muted)]">الإشعارات محظورة لهذا الموقع في إعدادات المتصفح</div>}
      {(state === "off" || state === "on") && (
        <div className="flex flex-wrap gap-2">
          {state === "off" && <button type="button" className="es-btn-accent disabled:opacity-50" onClick={enable} disabled={busy}>{busy ? "جارٍ التفعيل…" : "تفعيل الإشعارات"}</button>}
          {state === "on" && <button type="button" className="es-btn-accent disabled:opacity-50" onClick={test} disabled={busy}>إرسال إشعار تجريبي</button>}
          {state === "on" && <button type="button" className="es-btn-soft disabled:opacity-50" onClick={disable} disabled={busy}>إيقاف على هذا الجهاز</button>}
        </div>
      )}
      {msg && <Note m={msg} />}
    </section>
  );
}

/** Settings: the signed-in user's account and password change. */
export default function AccountClient({ email }: { email: string }) {
  const [cur, setCur] = useState(""); const [nw, setNw] = useState(""); const [again, setAgain] = useState("");
  const [show, setShow] = useState(false); const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mismatch = again.length > 0 && again !== nw;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (nw.length < 8) { setMsg({ ok: false, text: "يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل" }); return; }
    if (nw !== again) { setMsg({ ok: false, text: "تأكيد كلمة المرور غير مطابق" }); return; }
    if (nw === cur) { setMsg({ ok: false, text: "يجب أن تختلف كلمة المرور الجديدة عن الحالية" }); return; }
    setBusy(true);
    const r = await fetch("/api/account/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentPassword: cur, newPassword: nw }) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    setBusy(false);
    if (!r?.ok) { setMsg({ ok: false, text: j?.error || "تعذر تغيير كلمة المرور" }); return; }
    setMsg({ ok: true, text: "تم تغيير كلمة المرور بنجاح" }); setCur(""); setNw(""); setAgain("");
  }
  const type = show ? "text" : "password";
  return (
    <div className="mx-auto max-w-[520px] space-y-3">
      <section className="es-card">
        <h1 className="es-card-title">الحساب</h1>
        <div className="mt-1 text-sm text-[var(--muted)]">البريد: <span dir="ltr" className="text-[var(--ink)]">{email}</span></div>
      </section>
      <section className="es-card flex items-center justify-between gap-3">
        <div><h2 className="es-card-title">المظهر</h2><div className="es-card-sub mt-0.5">يُحفظ الاختيار على هذا الجهاز</div></div>
        <ThemeToggle className="es-btn-soft shrink-0 !min-h-10 !px-4 !text-sm" />
      </section>
      <PushCard />
      <section className="es-card">
        <Head className="mb-3" title="تغيير كلمة المرور" />
        <form onSubmit={submit} className="space-y-3">
          <label className="block"><span className={LABEL}>كلمة المرور الحالية</span><input className={FIELD} type={type} autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} required /></label>
          <label className="block"><span className={LABEL}>كلمة المرور الجديدة</span><input className={FIELD} type={type} autoComplete="new-password" value={nw} onChange={e => setNw(e.target.value)} required minLength={8} placeholder="8 أحرف على الأقل" /></label>
          <label className="block"><span className={LABEL}>تأكيد كلمة المرور الجديدة</span><input className={FIELD} type={type} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} required />
            {mismatch && <span className="mt-1 block text-xs text-[var(--danger)]">غير مطابقة للجديدة</span>}</label>
          <label className="flex items-center gap-2 text-xs text-[var(--muted)]"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} className="accent-[var(--accent-strong)]" />إظهار كلمات المرور</label>
          {msg && <Note m={msg} />}
          <button type="submit" className="es-btn-accent w-full disabled:opacity-50" disabled={busy || mismatch}>{busy ? "جارٍ الحفظ…" : "تغيير كلمة المرور"}</button>
        </form>
        <div className="mt-3 text-xs text-[var(--muted)]">نسيت كلمة المرور؟ تواصل مع المدير لإعادة تعيينها.</div>
      </section>
    </div>
  );
}
