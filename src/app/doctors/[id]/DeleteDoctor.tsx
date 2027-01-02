"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import type { DeletePreview } from "@/lib/doctor-delete";

/** The owner's «مسح الطبيب», which says what will happen before it does it; on an archived doctor, «استرجاع الطبيب». */
export default function DeleteDoctor({ id, name, active }: { id: string; name: string; active: boolean }) {
  const toast = useToast(), router = useRouter(), dlg = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false), [info, setInfo] = useState<DeletePreview | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { const g = dlg.current; if (!g) return; if (open && !g.open) g.showModal(); if (!open && g.open) g.close(); }, [open]);

  async function ask() {
    setInfo(null); setOpen(true);
    const r = await api<DeletePreview>(`/api/admin/doctors/${id}`);
    if (!r.ok) { setOpen(false); toast(r.error, "error"); return; }
    setInfo(r.data);
  }
  async function remove() {
    setBusy(true);
    const r = await api<{ mode: string }>(`/api/admin/doctors/${id}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(r.data.mode === "archive" ? "اتمسح الطبيب من القوائم، وزياراته محفوظة" : "اتمسح الطبيب نهائيًا", "success");
    router.push("/doctors"); router.refresh();
  }
  async function restore() {
    setBusy(true);
    const r = await api("/api/admin/doctor-archive", { body: { ids: [id] } });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("رجع الطبيب للقائمة", "success"); router.refresh();
  }

  if (!active) return <button type="button" disabled={busy} onClick={() => void restore()} className="es-btn-soft !min-h-11 !rounded-xl !px-4 !text-sm"><Icon name="repeat" size={16} />استرجاع الطبيب</button>;
  const notes = info && [
    info.mode === "archive" ? "هيختفي من قوائم الأطباء عندك وعند المناديب." : "ملوش زيارات ولا خطط ولا أي سجل، فهيتمسح نهائيًا ومش هيرجع.",
    info.mode === "archive" && (info.visits ? `زياراته السابقة (${info.visits}) هتفضل محفوظة في التقارير.` : "سجله السابق هيفضل محفوظ."),
    info.upcoming > 0 && `هيتشال من خطط المناديب الجاية (${info.upcoming} زيارة).`,
    info.focus && "هيتشال من أطباء التركيز.",
    info.mode === "archive" && "تقدر ترجّعه بعدين من «رفع ملف Excel»، في «الأطباء المؤرشفون».",
  ].filter((x): x is string => !!x);
  return <>
    <button type="button" onClick={() => void ask()} className="es-btn-soft !min-h-11 !rounded-xl !px-4 !text-sm !text-[var(--warn)]"><Icon name="trash" size={16} />مسح الطبيب</button>
    <dialog ref={dlg} onClose={() => setOpen(false)} aria-labelledby="del-doctor" className="m-auto w-[min(440px,92vw)] rounded-3xl border-0 bg-[var(--surface)] p-5 text-[var(--ink)] shadow-2xl backdrop:bg-black/45">
      <h2 id="del-doctor" className="text-lg font-semibold">مسح <bdi>{name}</bdi>؟</h2>
      {!notes ? <div className="es-shimmer mt-3 h-20 rounded-2xl" /> : <ul className="mt-3 list-disc space-y-1.5 ps-5 text-sm leading-6 text-[var(--ink-soft)]">{notes.map(n => <li key={n}>{n}</li>)}</ul>}
      <div className="mt-5 flex gap-2">
        <button type="button" disabled={!info || busy} onClick={() => void remove()} className="es-btn-navy flex-1 disabled:opacity-50">{busy ? "جارٍ المسح…" : "امسح الطبيب"}</button>
        <button type="button" onClick={() => setOpen(false)} className="es-btn-soft flex-1">إلغاء</button>
      </div>
    </dialog>
  </>;
}
