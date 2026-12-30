"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FIELD, LABEL, Note } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { signedIn } from "@/lib/sign-out";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setLoading(true);
    const res = await fetch("/api/auth/login", { method:"POST", headers:{ "content-type":"application/json" }, body: JSON.stringify({ email, password }) });
    const j = await res.json().catch(()=>null);
    setLoading(false);
    if (!res.ok) { setErr(j?.error ? (typeof j.error==="string"? j.error : "البريد الإلكتروني أو كلمة المرور غير صحيحة") : "خطأ في تسجيل الدخول"); return; }
    // the device now belongs to this session: the previous one's saved pages and pending sign-out are dropped first
    await signedIn();
    router.push("/"); router.refresh();
  }

  async function onForgot(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setLoading(true);
    const res = await fetch("/api/auth/forgot", { method:"POST", headers:{ "content-type":"application/json" }, body: JSON.stringify({ email }) });
    const j = await res.json().catch(()=>null);
    setLoading(false);
    if (!res.ok) { setErr(typeof j?.error === "string" ? j.error : "تعذر إرسال الطلب"); return; }
    setSent(j?.message || "تم إرسال الطلب إلى المدير.");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--page)] px-4 py-8" dir="rtl">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 text-center">
          <Logo variant="full" tone="onLight" markSize={170} className="es-on-light-only mb-2 h-auto w-[230px] sm:w-[260px]" />
          <span className="es-on-dark-only"><Logo variant="stacked" tone="onDark" markSize={72} className="mb-2" /></span>
          <h1 className="mt-4 text-[22px] font-semibold tracking-tight text-[var(--ink)]">{forgot ? "نسيت كلمة المرور" : "تسجيل الدخول"}</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">منصّة إدارة المبيعات والعلاقات الطبية</p>
        </div>
        <div className="es-card es-card-in !p-6">
          {forgot ? (
            sent ? (
              <div className="space-y-4 text-center">
                <Note tone="ok">{sent}</Note>
                <button type="button" className="es-btn-soft w-full" onClick={()=>{ setForgot(false); setSent(null); }}>العودة إلى تسجيل الدخول</button>
              </div>
            ) : (
              <form onSubmit={onForgot} className="space-y-4">
                <p className="text-sm leading-6 text-[var(--muted)]">أدخل بريدك الإلكتروني، وسيُرسل طلب إلى المدير لتعيين كلمة مرور جديدة لك.</p>
                <label className="block">
                  <span className={LABEL}>البريد الإلكتروني</span>
                  <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@eliteskinsa.com" type="email" dir="ltr" required autoComplete="email" className={`${FIELD} text-left`} />
                </label>
                {err && <Note tone="bad">{err}</Note>}
                <button type="submit" disabled={loading} className="es-btn-accent w-full disabled:opacity-60">{loading ? "جاري الإرسال..." : "إرسال الطلب"}</button>
                <button type="button" onClick={()=>{ setForgot(false); setErr(null); }} className="block w-full text-center text-sm text-[var(--muted)] hover:underline">العودة إلى تسجيل الدخول</button>
              </form>
            )
          ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <label className="block">
              <span className={LABEL}>البريد الإلكتروني</span>
              <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@eliteskinsa.com" type="email" dir="ltr" required autoComplete="email" className={`${FIELD} text-left`} />
            </label>
            <label className="block">
              <span className={LABEL}>كلمة المرور</span>
              <input value={password} onChange={e=>setPassword(e.target.value)} placeholder="••••••••" type="password" required autoComplete="current-password" className={FIELD} />
            </label>
            {err && <Note tone="bad">{err}</Note>}
            <button type="submit" disabled={loading} className="es-btn-accent w-full disabled:opacity-60">{loading ? "جاري التحميل..." : "دخول"}</button>
            <button type="button" onClick={()=>{ setForgot(true); setErr(null); setSent(null); }} className="block w-full text-center text-sm font-medium text-[var(--accent-text)] hover:underline">نسيت كلمة المرور؟</button>
          </form>
          )}
        </div>
      </div>
    </div>
  );
}
