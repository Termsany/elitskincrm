"use client";
import { useCallback, useEffect, useState } from "react";
import { finishPendingSignOut, SIGNOUT_EVENT, signOutPending } from "@/lib/sign-out";

/**
 * Shown over the whole app while a sign-out has not been confirmed by the server (the rep signed out with no connection, or the
 * server answered with an error). This device is already cleaned; the request is repeated when the connection is back and on
 * «إعادة المحاولة». It also covers the login form, so the late logout answer cannot end a session opened after it.
 */
export default function SignOutPending() {
  const [pending, setPending] = useState(false);
  const [trying, setTrying] = useState(false);
  const finish = useCallback(async () => {
    if (!signOutPending()) { setPending(false); return; }
    setPending(true); setTrying(true);
    const done = await finishPendingSignOut();
    setTrying(false);
    if (!done) return;
    setPending(false);
    if (!window.location.pathname.startsWith("/login")) window.location.replace("/login");
  }, []);
  useEffect(() => {
    if (window.self !== window.top) return;
    const check = () => { void finish(); };
    check();
    window.addEventListener(SIGNOUT_EVENT, check); window.addEventListener("online", check); window.addEventListener("storage", check);
    return () => { window.removeEventListener(SIGNOUT_EVENT, check); window.removeEventListener("online", check); window.removeEventListener("storage", check); };
  }, [finish]);
  if (!pending) return null;
  return <div dir="rtl" role="alertdialog" aria-modal="true" aria-labelledby="signout-pending-title" className="fixed inset-0 z-[200] grid place-items-center bg-[var(--page)] p-4">
    <div className="es-card w-full max-w-[420px] !p-6 text-center">
      <h1 id="signout-pending-title" className="text-lg font-semibold text-[var(--ink)]">لم يكتمل تسجيل الخروج</h1>
      <p className="mt-2 text-sm leading-7 text-[var(--muted)]">سُجّل الخروج على هذا الجهاز ومُسحت الصفحات المحفوظة عليه، لكن تعذر إبلاغ الخادم بإنهاء الجلسة. سيكتمل تسجيل الخروج تلقائيًا عند عودة الاتصال، ولا يُفتح التطبيق على هذا الجهاز قبل ذلك.</p>
      <p className="mt-2 text-sm leading-7 text-[var(--muted)]">الزيارات والحضور غير المرسلة تبقى محفوظة على الجهاز وتُرسل عند دخول صاحبها.</p>
      <button type="button" onClick={() => void finish()} disabled={trying} className="es-btn-accent mt-4 min-h-12 w-full disabled:opacity-60">{trying ? "جارٍ إكمال تسجيل الخروج…" : "إعادة المحاولة"}</button>
    </div>
  </div>;
}
