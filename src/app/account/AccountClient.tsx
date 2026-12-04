"use client";
import { useEffect, useState } from "react";
import { Card, Button, Input, Label } from "@/components/ui";
import { ThemeToggle } from "@/components/ThemeToggle";

type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";
const PUSH_LABEL: Record<PushState, string> = { loading: "…", unsupported: "غير مدعوم", "ios-install": "غير مدعوم", denied: "غير مفعّلة", off: "غير مفعّلة", on: "مفعّلة على هذا الجهاز" };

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
    <Card className="p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-extrabold text-[var(--navy)]">إشعارات الجوال</div>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${state === "on" ? "bg-emerald-50 text-emerald-800" : "bg-[var(--sky-light)] text-[var(--muted)]"}`}>{PUSH_LABEL[state]}</span>
      </div>
      {state === "ios-install" && <div className="mt-2 text-xs text-[var(--muted)]">على iPhone: أضف التطبيق إلى الشاشة الرئيسية أولًا من زر المشاركة</div>}
      {state === "denied" && <div className="mt-2 text-xs text-[var(--muted)]">الإشعارات محظورة لهذا الموقع في إعدادات المتصفح</div>}
      {(state === "off" || state === "on") && (
        <div className="mt-3 flex flex-wrap gap-2">
          {state === "off" && <Button type="button" onClick={enable} disabled={busy}>{busy ? "جارٍ التفعيل…" : "تفعيل الإشعارات"}</Button>}
          {state === "on" && <Button type="button" onClick={test} disabled={busy}>إرسال إشعار تجريبي</Button>}
          {state === "on" && <Button type="button" variant="outline" onClick={disable} disabled={busy}>إيقاف على هذا الجهاز</Button>}
        </div>
      )}
      {msg && <div className={`mt-3 rounded-xl border p-3 text-sm ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}>{msg.text}</div>}
    </Card>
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
    <div className="mt-4 space-y-4 max-w-[480px]">
      <Card className="p-5">
        <div className="text-sm font-extrabold text-[var(--navy)]">الحساب</div>
        <div className="mt-1 text-sm text-[var(--muted)]">البريد: <span dir="ltr">{email}</span></div>
      </Card>
      <Card className="flex items-center justify-between gap-3 p-5">
        <div><div className="text-sm font-extrabold text-[var(--navy)]">المظهر</div><div className="mt-0.5 text-xs text-[var(--muted)]">الوضع الليلي أريح للعين ليلًا. يُحفظ الاختيار على هذا الجهاز.</div></div>
        <ThemeToggle className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)]" />
      </Card>
      <PushCard />
      <Card className="p-5">
        <div className="mb-3 text-sm font-extrabold text-[var(--navy)]">تغيير كلمة المرور</div>
        <form onSubmit={submit} className="space-y-3">
          <div><Label>كلمة المرور الحالية</Label><Input type={type} autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} required /></div>
          <div><Label>كلمة المرور الجديدة</Label><Input type={type} autoComplete="new-password" value={nw} onChange={e => setNw(e.target.value)} required minLength={8} placeholder="8 أحرف على الأقل" /></div>
          <div><Label>تأكيد كلمة المرور الجديدة</Label><Input type={type} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} required />
            {mismatch && <div className="mt-1 text-xs text-red-700">غير مطابقة للجديدة</div>}</div>
          <label className="flex items-center gap-2 text-xs text-[var(--muted)]"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />إظهار كلمات المرور</label>
          {msg && <div className={`rounded-xl border p-3 text-sm ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}>{msg.text}</div>}
          <Button type="submit" className="w-full" disabled={busy || mismatch}>{busy ? "جارٍ الحفظ…" : "تغيير كلمة المرور"}</Button>
        </form>
        <div className="mt-3 text-xs text-[var(--muted)]">نسيت كلمة المرور؟ تواصل مع المدير من لوحة الإدارة ← المناديب ← كلمة المرور</div>
      </Card>
    </div>
  );
}
