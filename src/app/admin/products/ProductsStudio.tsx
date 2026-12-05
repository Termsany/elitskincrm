"use client";
import { addDays, riyadhToday } from "@/lib/fmt";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import DetailingPresenter from "@/components/detailing/DetailingPresenter";
import { BrochureCover, PageThumb } from "@/components/detailing/BrochureViewer";
import { brochureUrl, loadPdf } from "@/components/detailing/pdf";
import { lines, type Brochure, type DetailProduct } from "@/components/detailing/types";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, AREA, DANGER_SM, Empty, FIELD, LABEL, Note, Pill, SOFT_SM, Stat, Track } from "@/components/office/kit";
const daysAgo = (n: number) => addDays(riyadhToday(), -n);

type Stats = { presented: number; interested: number; neutral: number; not_interested: number; doctors: number; reps: number; last: string | null };
type SP = DetailProduct & {
  active: boolean; sort_order: number; created_at: string; reps_count: number; in_use: boolean;
  presentations: Stats; items: { samples: number; orders: number }; detailing: { sessions: number; seconds: number };
  top_pages: Array<{ brochure_id: string | null; page: number; seconds: number }>;
};
type Tab = "info" | "brochures" | "points" | "image" | "stats";
/** Product colour choices (data: the colour the reps see on the product, not a theme colour). */
const COLORS = ["#10484f", "#0f766e", "#2563eb", "#7c3aed", "#db2777", "#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#334155"];
const TABS: Array<[Tab, string]> = [["info", "البيانات"], ["brochures", "البروشورات"], ["points", "نقاط الشرح"], ["image", "الصورة"], ["stats", "الأداء"]];
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`;
const ago = (s: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", year: "numeric" }).format(new Date(s));

async function pdfPages(file: File): Promise<number> {
  if (file.type !== "application/pdf") return 1;
  const url = URL.createObjectURL(file);
  try { const d = await loadPdf(url); return d.numPages; } catch { return 1; } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}
function upload(url: string, method: string, form: FormData, onProgress: (p: number) => void): Promise<{ ok: boolean; error?: string }> {
  return new Promise(resolve => {
    const x = new XMLHttpRequest(); x.open(method, url);
    x.upload.onprogress = e => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    x.onload = () => { let error = "تعذر الرفع"; try { error = JSON.parse(x.responseText).error || error; } catch { /* */ } resolve(x.status < 300 ? { ok: true } : { ok: false, error }); };
    x.onerror = () => resolve({ ok: false, error: "انقطع الاتصال" });
    x.send(form);
  });
}

export default function ProductsStudio() {
  const toast = useToast();
  const [ps, setPs] = useState<SP[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("info");
  const [preview, setPreview] = useState<{ id: string; brochureId?: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [q, setQ] = useState("");
  const [drag, setDrag] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/admin/products/studio", { cache: "no-store" });
    if (r.ok) { const j = await r.json(); setPs(j.products); setSel(s => s ?? j.products[0]?.id ?? null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const p = ps?.find(x => x.id === sel) || null;
  const shown = useMemo(() => (ps || []).filter(x => !q.trim() || `${x.name} ${x.category} ${x.tagline}`.toLowerCase().includes(q.trim().toLowerCase())), [ps, q]);
  const totals = useMemo(() => ({
    active: ps?.filter(x => x.active).length || 0, brochures: ps?.reduce((a, x) => a + x.brochures.length, 0) || 0,
    missing: ps?.filter(x => x.active && !x.brochures.some(b => b.active)).length || 0, presented: ps?.reduce((a, x) => a + Number(x.presentations?.presented || 0), 0) || 0,
  }), [ps]);

  async function create() {
    const name = newName.trim(); if (name.length < 2) return;
    const r = await fetch("/api/admin/products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast(typeof j.error === "string" ? j.error : "تعذر الإضافة", "error"); return; }
    setNewName(""); await load(); setSel(j.id); setTab("info"); toast("تمت إضافة المنتج. أكمل بياناته وارفع البروشور", "success");
  }
  async function reorder(ids: string[]) {
    setPs(list => list ? ids.map(id => list.find(x => x.id === id)!).filter(Boolean) : list);
    await fetch("/api/admin/products/reorder", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
  }
  function dropOn(target: string) {
    if (!ps || !drag || drag === target) return;
    const ids = ps.map(x => x.id).filter(id => id !== drag); ids.splice(ids.indexOf(target), 0, drag); setDrag(null); void reorder(ids);
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {([["منتجات نشطة", totals.active, false], ["بروشورات مرفوعة", totals.brochures, false], ["منتجات بدون بروشور", totals.missing, totals.missing > 0], ["مرات الشرح (90 يوم)", totals.presented, false]] as Array<[string, number, boolean]>).map(([l, v, w]) =>
          <div key={l} className="es-card"><Stat label={l} value={ps ? v : "…"} tone={w ? "warn" : undefined} /></div>)}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
        {/* List */}
        <div className="es-card min-w-0 !p-3 lg:sticky lg:top-4">
          <div className="flex gap-2 mb-3">
            <input value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => e.key === "Enter" && create()} placeholder="اسم منتج جديد" className={`${FIELD} flex-1`} />
            <button onClick={create} disabled={newName.trim().length < 2} className="es-btn-accent shrink-0 whitespace-nowrap !px-4 disabled:opacity-40"><Icon name="new-visit" size={16} />إضافة</button>
          </div>
          <label className="relative mb-2 block"><Icon name="search" size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="بحث" aria-label="بحث في المنتجات" className={`${FIELD} pr-10`} /></label>
          <div className="text-[11px] text-[var(--muted)] mb-2 px-1">اسحب المنتج لتغيير ترتيبه عند المناديب</div>
          <div className="space-y-1.5 max-h-[70vh] overflow-y-auto">
            {!ps && [0, 1, 2].map(i => <div key={i} className="es-shimmer h-16 rounded-2xl" />)}
            {shown.map(x => {
              const warn = x.active && (!x.brochures.some(b => b.active) ? "بدون بروشور" : !lines(x.detailing_points).length ? "بدون نقاط شرح" : "");
              return <div key={x.id} draggable={!q} onDragStart={() => setDrag(x.id)} onDragOver={e => e.preventDefault()} onDrop={() => dropOn(x.id)}
                onClick={() => setSel(x.id)} aria-current={sel === x.id ? "true" : undefined} className={`flex cursor-pointer items-center gap-3 rounded-2xl p-2 transition hover:bg-[var(--surface-2)] aria-[current=true]:bg-[var(--accent-soft)] ${drag === x.id ? "opacity-40" : ""}`}>
                <span className="hidden cursor-grab select-none text-[var(--muted)] sm:block" aria-hidden><Icon name="dots" size={16} /></span>
                <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl text-xs font-semibold text-[white]" style={{ background: x.color }}>
                  {x.brochures[0] ? <BrochureCover url={brochureUrl(x.brochures[0].id)} mime={x.brochures[0].mime} className="h-full w-full bg-[white]" /> : x.name.slice(0, 2)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="truncate font-medium text-[var(--ink)]">{x.name}</div>
                  <div className="text-[11px] text-[var(--muted)] truncate">{x.brochures.length} بروشور{x.brochures.some(b => b.mime === "text/html") ? " · تفاعلي" : ""} · {x.presentations?.presented || 0} شرح</div>
                </div>
                {!x.active ? <Pill>موقوف</Pill>
                  : warn ? <span title={warn} aria-label={warn} className="text-[var(--warn)]"><Icon name="warn" size={16} /></span> : null}
              </div>;
            })}
          </div>
        </div>

        {/* Editor */}
        {p ? <div className="es-card min-w-0 overflow-hidden !p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div className="flex min-w-0 items-center gap-3"><span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden />
              <div className="min-w-0"><div className="text-xs text-[var(--muted)]">{p.category || "منتج"} · آخر تحديث {p.content_updated_at ? ago(p.content_updated_at) : "—"}</div><div className="truncate text-xl font-semibold tracking-tight text-[var(--ink)]">{p.name}</div>{p.tagline && <div className="text-sm text-[var(--muted)]">{p.tagline}</div>}</div></div>
            <div className="flex gap-2">
              <button onClick={() => setPreview({ id: p.id })} className="es-btn-accent"><Icon name="expand" size={16} />معاينة كما يراها المندوب</button>
            </div>
          </div>
          <nav className="es-tabs px-5" aria-label="أقسام المنتج">
            {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? "true" : undefined} className="es-tabpill !bg-[var(--surface-2)] aria-[current=true]:!bg-[var(--surface-3)]">{l}{k === "brochures" && <span className="es-bellcount">{p.brochures.length}</span>}</button>)}
          </nav>
          <div className="p-5">
            {tab === "info" && <InfoTab key={p.id} p={p} all={ps || []} onSaved={load} onDeleted={() => { setSel(null); void load(); }} />}
            {tab === "brochures" && <BrochuresTab key={p.id} p={p} onChanged={load} onPreview={bid => setPreview({ id: p.id, brochureId: bid })} />}
            {tab === "points" && <PointsTab key={p.id} p={p} onSaved={load} />}
            {tab === "image" && <ImageTab key={p.id} p={p} onChanged={load} />}
            {tab === "stats" && <StatsTab p={p} />}
          </div>
        </div> : <div className="es-card">{ps ? <Empty icon="products" title="اختر منتجًا أو أضف منتجًا جديدًا" /> : <div className="es-shimmer h-64 rounded-2xl" />}</div>}
      </div>

      {preview && ps && <DetailingPresenter admin products={ps} startId={preview.id} startBrochureId={preview.brochureId} onClose={() => setPreview(null)} />}
    </div>
  );
}

// ───────── tabs ─────────
function useSaver(id: string, onSaved: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (patch: Record<string, unknown>, msg = "تم الحفظ") => {
    setBusy(true);
    const r = await fetch(`/api/admin/products/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
    setBusy(false);
    if (r.ok) { toast(msg, "success"); onSaved(); return true; }
    const j = await r.json().catch(() => ({})); toast(typeof j.error === "string" ? j.error : "تعذر الحفظ", "error"); return false;
  };
  return { busy, save };
}

function InfoTab({ p, all, onSaved, onDeleted }: { p: SP; all: SP[]; onSaved: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: p.name, tagline: p.tagline, category: p.category, color: p.color, description: p.description });
  const { busy, save } = useSaver(p.id, onSaved);
  const dirty = (Object.keys(f) as Array<keyof typeof f>).some(k => f[k] !== (p as Record<string, unknown>)[k]);
  const cats = [...new Set(all.map(x => x.category).filter(Boolean))];
  async function remove() {
    if (!confirm(`حذف «${p.name}» نهائياً؟`)) return;
    const r = await fetch(`/api/admin/products/${p.id}`, { method: "DELETE" });
    if (r.ok) { toast("تم حذف المنتج", "success"); onDeleted(); } else { const j = await r.json().catch(() => ({})); toast(typeof j.error === "string" ? j.error : "تعذر الحذف", "error"); }
  }
  return (
    <div className="grid lg:grid-cols-[1fr_280px] gap-6">
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block"><span className={LABEL}>اسم المنتج</span><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className={FIELD} /></label>
          <label className="block"><span className={LABEL}>الفئة</span><input list="cats" value={f.category} onChange={e => setF({ ...f, category: e.target.value })} placeholder="مثال: عناية بالشعر" className={FIELD} /><datalist id="cats">{cats.map(c => <option key={c} value={c} />)}</datalist></label>
        </div>
        <label className="block"><span className={LABEL}>جملة تعريفية قصيرة (تظهر على البطاقة)</span><input value={f.tagline} maxLength={140} onChange={e => setF({ ...f, tagline: e.target.value })} placeholder="مثال: علاج متكامل لتساقط الشعر بنتائج من أول شهر" className={FIELD} /></label>
        <label className="block"><span className={LABEL}>الوصف</span><textarea rows={5} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} className={AREA} /></label>
        <div><span className={LABEL}>لون المنتج (يميّزه في العرض والبطاقات)</span>
          <div className="flex flex-wrap items-center gap-2 mt-1.5">{COLORS.map(c => <button key={c} onClick={() => setF({ ...f, color: c })} aria-pressed={f.color === c} className="h-8 w-8 rounded-full transition aria-pressed:scale-110 aria-pressed:ring-2 aria-pressed:ring-[var(--ink)] aria-pressed:ring-offset-2 aria-pressed:ring-offset-[var(--surface)]" style={{ background: c }} aria-label={c} />)}
            <input type="color" value={f.color} onChange={e => setF({ ...f, color: e.target.value })} className="h-8 w-10 cursor-pointer rounded-lg bg-transparent" title="لون مخصص" /></div></div>
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <button disabled={!dirty || busy || f.name.trim().length < 2} onClick={() => save(f)} className="es-btn-accent disabled:opacity-40">{busy ? "جاري الحفظ…" : "حفظ التعديلات"}</button>
          {dirty && <button onClick={() => setF({ name: p.name, tagline: p.tagline, category: p.category, color: p.color, description: p.description })} className="es-btn-soft">تراجع</button>}
          {dirty && <span className="text-xs text-[var(--warn)]">توجد تعديلات غير محفوظة</span>}
        </div>
      </div>
      <div className="space-y-3">
        <div className="rounded-2xl bg-[var(--surface-2)] p-4">
          <div className="flex items-center justify-between gap-3"><div><div className="font-medium text-[var(--ink)]">ظاهر للمناديب</div><div className="text-xs text-[var(--muted)]">إذا أُوقف فلن يظهر في العرض ولا في تسجيل الزيارة</div></div>
            <button onClick={() => save({ active: !p.active }, p.active ? "تم إيقاف المنتج" : "تم تفعيل المنتج")} className={`relative h-7 w-12 shrink-0 rounded-full transition ${p.active ? "bg-[var(--accent-strong)]" : "bg-[var(--bar)]"}`} aria-pressed={p.active} aria-label="ظاهر للمناديب"><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-[var(--surface)] transition-all ${p.active ? "right-0.5" : "right-[1.375rem]"}`} /></button></div>
        </div>
        <div className="space-y-1.5 rounded-2xl bg-[var(--surface-2)] p-4 text-sm">
          <div className="flex justify-between"><span className="text-[var(--muted)]">مناديب المنتج</span><b className="font-medium text-[var(--ink)]">{p.reps_count}</b></div>
          <div className="flex justify-between"><span className="text-[var(--muted)]">تاريخ الإضافة</span><b className="font-medium text-[var(--ink)]">{ago(p.created_at)}</b></div>
          <div className="flex justify-between"><span className="text-[var(--muted)]">نسخة المحتوى</span><b className="font-medium text-[var(--ink)]">{p.detailing_version || "—"}</b></div>
        </div>
        {p.in_use ? <Note>المنتج مستخدم في زيارات أو مرتبط بمناديب، لذا لا يمكن حذفه. يمكنك إيقافه بدلًا من ذلك.</Note>
          : <button onClick={remove} className={`${DANGER_SM} w-full`}><Icon name="trash" size={15} />حذف المنتج نهائيًا</button>}
      </div>
    </div>
  );
}

const BROCHURE_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,.html,.htm,text/html";
const isHtml = (f: File) => /\.html?$/i.test(f.name) || f.type === "text/html";
function brochureFileError(f: File): string | null {
  const ok = isHtml(f) || ["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(f.type);
  if (!ok) return `«${f.name}» نوعه غير مدعوم. المسموح PDF أو صور أو HTML`;
  if (!f.size) return `«${f.name}» فارغ`;
  if (f.size > 19 * 1024 * 1024) return `«${f.name}» أكبر من 19 ميجابايت`;
  return null;
}

function BrochuresTab({ p, onChanged, onPreview }: { p: SP; onChanged: () => void; onPreview: (bid: string) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [queue, setQueue] = useState<Array<{ name: string; pct: number; error?: string }>>([]);
  const [open, setOpen] = useState<string | null>(null);

  async function addFiles(files: FileList | File[]) {
    const list = [...files];
    for (const f of list) {
      const idx = queue.length + list.indexOf(f);
      setQueue(q => [...q, { name: f.name, pct: 0 }]);
      const bad = brochureFileError(f);
      if (bad) { setQueue(q => q.map((x, i) => i === idx ? { ...x, error: bad } : x)); toast(bad, "error"); continue; }
      const form = new FormData(); form.append("file", f); form.append("pages", String(await pdfPages(f)));
      const r = await upload(`/api/admin/products/${p.id}/brochures`, "POST", form, pct => setQueue(q => q.map((x, i) => i === idx ? { ...x, pct } : x)));
      setQueue(q => q.map((x, i) => i === idx ? { ...x, pct: 100, error: r.ok ? undefined : r.error } : x));
      if (!r.ok) toast(r.error || "تعذر الرفع", "error"); else toast(isHtml(f) ? `تم رفع «${f.name}» كعرض تفاعلي` : `تم رفع «${f.name}»`, "success");
    }
    onChanged(); setTimeout(() => setQueue(q => q.filter(x => x.error)), 1500);
  }
  async function patch(b: Brochure, body: Record<string, unknown>) {
    const r = await fetch(`/api/admin/products/brochures/${b.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) onChanged(); else toast("تعذر الحفظ", "error");
  }
  async function replace(b: Brochure, f: File) {
    const bad = brochureFileError(f); if (bad) { toast(bad, "error"); return; }
    const form = new FormData(); form.append("file", f); form.append("pages", String(await pdfPages(f)));
    const r = await upload(`/api/admin/products/brochures/${b.id}`, "PATCH", form, () => {});
    if (r.ok) { toast("تم استبدال الملف", "success"); onChanged(); } else toast(r.error || "تعذر الاستبدال", "error");
  }
  async function remove(b: Brochure) {
    if (!confirm(`حذف «${b.title || b.file_name}»؟`)) return;
    const r = await fetch(`/api/admin/products/brochures/${b.id}`, { method: "DELETE" });
    if (r.ok) { toast("تم الحذف", "success"); onChanged(); } else toast("تعذر الحذف", "error");
  }
  async function move(i: number, d: number) {
    const ids = p.brochures.map(b => b.id); const j = i + d; if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await fetch("/api/admin/products/reorder", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, productId: p.id }) });
    onChanged();
  }

  return (
    <div className="space-y-4">
      <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); void addFiles(e.dataTransfer.files); }}
        onClick={() => input.current?.click()} className={`cursor-pointer rounded-[24px] border-2 border-dashed p-8 text-center transition ${over ? "border-[var(--accent-strong)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"}`}>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--surface)] text-[var(--accent-text)]"><Icon name="upload" size={22} /></span>
        <div className="mt-3 font-semibold text-[var(--ink)]">اسحب البروشورات هنا أو اضغط للاختيار</div>
        <div className="text-xs text-[var(--muted)] mt-1">PDF أو صور (JPG / PNG / WEBP) أو عرض HTML تفاعلي · حتى 19 ميجابايت للملف · يمكنك رفع أكثر من ملف دفعة واحدة</div>
        <input ref={input} type="file" multiple accept={BROCHURE_ACCEPT} className="hidden" onChange={e => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
      </div>
      {queue.length > 0 && <div className="space-y-1.5">{queue.map((x, i) => <div key={i} className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm"><div className="flex justify-between gap-2"><span className="truncate">{x.name}</span><span className={x.error ? "text-[var(--danger)]" : "tabular-nums text-[var(--muted)]"}>{x.error || `${x.pct}%`}</span></div>{!x.error && <div className="mt-2"><Track value={x.pct} /></div>}</div>)}</div>}

      {!p.brochures.length && !queue.length && <p className="py-4 text-center text-sm text-[var(--muted)]">لا توجد بروشورات لهذا المنتج بعد</p>}
      <div className="space-y-3">
        {p.brochures.map((b, i) => (
          <div key={b.id} className={`rounded-2xl bg-[var(--surface-2)] p-3 ${b.active ? "" : "opacity-70"}`}>
            <div className="flex gap-3">
              <button onClick={() => onPreview(b.id)} className="h-28 w-20 shrink-0 overflow-hidden rounded-xl bg-[white]" title="معاينة"><BrochureCover url={brochureUrl(b.id)} mime={b.mime} className="h-full w-full" /></button>
              <div className="flex-1 min-w-0 space-y-1.5">
                <input defaultValue={b.title} placeholder="عنوان البروشور" onBlur={e => e.target.value.trim() !== b.title && patch(b, { title: e.target.value })} className="w-full rounded-xl bg-transparent px-2 py-1 font-medium text-[var(--ink)] outline-none hover:bg-[var(--surface)] focus:bg-[var(--field)] focus:ring-2 focus:ring-[var(--accent-strong)]" />
                <div className="text-xs text-[var(--muted)] px-2">{b.mime === "application/pdf" ? `${b.pages} صفحة` : b.mime === "text/html" ? <Pill tone="ok">عرض تفاعلي</Pill> : "صورة"} · {kb(b.size_bytes)} · {b.file_name} · {ago(b.updated_at)}</div>
                <div className="flex flex-wrap gap-1.5 px-1 pt-1">
                  <button onClick={() => onPreview(b.id)} className={ACCENT_SM}><Icon name="expand" size={14} />معاينة</button>
                  {b.mime === "application/pdf" && b.pages > 1 && <button onClick={() => setOpen(open === b.id ? null : b.id)} className={SOFT_SM}>{open === b.id ? "إخفاء الصفحات" : "عرض الصفحات"}</button>}
                  <label className={`${SOFT_SM} cursor-pointer`}>استبدال الملف<input type="file" accept={BROCHURE_ACCEPT} className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void replace(b, f); e.target.value = ""; }} /></label>
                  <a href={brochureUrl(b.id)} target="_blank" rel="noreferrer" className={SOFT_SM}>تنزيل</a>
                  <button onClick={() => patch(b, { active: !b.active })} className={SOFT_SM}>{b.active ? "إخفاء عن المناديب" : "إظهار للمناديب"}</button>
                  <button onClick={() => remove(b)} className={DANGER_SM}>حذف</button>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <button disabled={i === 0} onClick={() => move(i, -1)} className="es-iconbtn es-iconbtn-sm disabled:opacity-30" title="إلى الأعلى" aria-label="إلى الأعلى">▲</button>
                <button disabled={i === p.brochures.length - 1} onClick={() => move(i, 1)} className="es-iconbtn es-iconbtn-sm disabled:opacity-30" title="إلى الأسفل" aria-label="إلى الأسفل">▼</button>
              </div>
            </div>
            {open === b.id && <div className="mt-3 flex gap-2 overflow-x-auto rounded-xl bg-[var(--surface)] p-2" dir="ltr">{Array.from({ length: b.pages }, (_, n) => <PageThumb key={n} url={brochureUrl(b.id)} n={n + 1} height={110} onClick={() => onPreview(b.id)} />)}</div>}
            {!b.active && <div className="mt-2 px-1 text-[11px] text-[var(--muted)]">مخفي عن المناديب</div>}
          </div>
        ))}
      </div>
      {p.brochures.length > 1 && <div className="text-xs text-[var(--muted)]">أول بروشور ظاهر هو الذي يُفتح تلقائيًا لدى المندوب، وتظهر البقية كتبويبات أعلى العرض.</div>}
    </div>
  );
}

function ListEditor({ label, hint, items, setItems, placeholder }: { label: string; hint: string; items: string[]; setItems: (x: string[]) => void; placeholder: string }) {
  return (
    <div>
      <div className="font-medium text-[var(--ink)]">{label}</div><div className="mb-2 text-xs text-[var(--muted)]">{hint}</div>
      <div className="space-y-1.5">
        {items.map((x, i) => <div key={i} className="flex gap-1.5 items-start">
          <span className="mt-2.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent-text)]">{i + 1}</span>
          <textarea rows={1} value={x} onChange={e => setItems(items.map((y, j) => j === i ? e.target.value : y))} className={AREA} />
          <div className="flex flex-col"><button disabled={!i} onClick={() => { const n = [...items]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setItems(n); }} aria-label="إلى الأعلى" className="h-5 w-6 text-[10px] text-[var(--muted)] disabled:opacity-20">▲</button><button disabled={i === items.length - 1} onClick={() => { const n = [...items]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; setItems(n); }} aria-label="إلى الأسفل" className="h-5 w-6 text-[10px] text-[var(--muted)] disabled:opacity-20">▼</button></div>
          <button onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label="حذف" className="mt-2 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--danger)] hover:bg-[var(--surface-2)]"><Icon name="x" size={15} /></button>
        </div>)}
      </div>
      <button onClick={() => setItems([...items, ""])} className="es-btn-soft mt-2 w-full">+ {placeholder}</button>
    </div>
  );
}

function PointsTab({ p, onSaved }: { p: SP; onSaved: () => void }) {
  const [pts, setPts] = useState(lines(p.detailing_points));
  const [qs, setQs] = useState(lines(p.key_questions));
  const [ver, setVer] = useState(p.detailing_version || "1.0");
  const { busy, save } = useSaver(p.id, onSaved);
  const clean = (a: string[]) => a.map(x => x.trim()).filter(Boolean).join("\n");
  const dirty = clean(pts) !== clean(lines(p.detailing_points)) || clean(qs) !== clean(lines(p.key_questions)) || ver !== (p.detailing_version || "1.0");
  const bump = () => { const m = ver.match(/^(\d+)\.(\d+)$/); setVer(m ? `${m[1]}.${Number(m[2]) + 1}` : ver); };
  return (
    <div className="grid lg:grid-cols-[1fr_320px] gap-6">
      <div className="space-y-6">
        <ListEditor label="الرسائل الأساسية" hint="النقاط التي يجب أن يذكرها المندوب. تظهر له قائمةَ تحقق أثناء العرض ولا يراها الطبيب." items={pts} setItems={setPts} placeholder="إضافة رسالة" />
        <ListEditor label="أسئلة لبدء الحوار" hint="أسئلة يطرحها على الطبيب لفتح النقاش" items={qs} setItems={setQs} placeholder="إضافة سؤال" />
        <div className="flex flex-wrap items-end gap-2">
          <label className="block"><span className={LABEL}>نسخة المحتوى</span><input value={ver} onChange={e => setVer(e.target.value)} className={`${FIELD} !w-28`} /></label>
          <button onClick={bump} className="es-btn-soft">رفع النسخة</button>
          <button disabled={!dirty || busy} onClick={() => save({ detailing_points: clean(pts), key_questions: clean(qs), detailing_version: ver })} className="es-btn-accent disabled:opacity-40">{busy ? "جاري الحفظ…" : "حفظ"}</button>
        </div>
      </div>
      <div className="rounded-[24px] bg-[var(--surface-3)] p-3"><div className="mb-2 px-1 text-[11px] text-[var(--muted)]">هكذا تظهر للمندوب</div>
        <div className="space-y-3 rounded-2xl bg-[var(--surface)] p-4 text-sm">
          <div className="flex items-center gap-2 font-semibold text-[var(--ink)]"><span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} aria-hidden />{p.name}</div>
          {clean(pts) && <div className="space-y-1.5">{pts.filter(x => x.trim()).map((x, i) => <div key={i} className="flex gap-2 rounded-xl bg-[var(--surface-2)] p-2"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-[var(--surface)] text-xs">{i + 1}</span>{x}</div>)}</div>}
          {clean(qs) && <div className="space-y-1.5">{qs.filter(x => x.trim()).map((x, i) => <div key={i} className="flex gap-2 rounded-xl bg-[var(--accent-soft)] p-2 text-[var(--accent-text)]"><Icon name="requests" size={15} className="mt-0.5 shrink-0" />{x}</div>)}</div>}
          {!clean(pts) && !clean(qs) && <div className="py-6 text-center text-[var(--muted)]">أضف أول نقطة شرح</div>}
        </div>
      </div>
    </div>
  );
}

function ImageTab({ p, onChanged }: { p: SP; onChanged: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(0);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function send(f: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) { toast("يجب أن تكون الصورة JPG أو PNG أو WEBP", "error"); return; }
    const form = new FormData(); form.append("image", f);
    const r = await upload(`/api/admin/products/${p.id}/image`, "POST", form, () => {});
    if (r.ok) { toast("تم رفع الصورة", "success"); setV(x => x + 1); onChanged(); } else toast(r.error || "تعذر الرفع", "error");
  }
  async function remove() { if (!confirm("حذف صورة المنتج؟")) return; const r = await fetch(`/api/admin/products/${p.id}/image`, { method: "DELETE" }); if (r.ok) { onChanged(); toast("تم الحذف", "success"); } }
  return (
    <div className="grid sm:grid-cols-2 gap-6 items-start">
      <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void send(f); }} onClick={() => input.current?.click()}
        className={`grid aspect-square cursor-pointer place-items-center overflow-hidden rounded-[24px] border-2 border-dashed ${over ? "border-[var(--accent-strong)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"}`}>
        {p.image_available ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/admin/products/${p.id}/image?v=${v}-${p.content_updated_at}`} alt="" className="h-full w-full object-contain" />
          : <div className="p-6 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--surface)] text-[var(--accent-text)]"><Icon name="upload" size={22} /></span><div className="mt-3 font-semibold text-[var(--ink)]">اسحب صورة المنتج هنا</div><div className="text-xs text-[var(--muted)]">JPG / PNG / WEBP</div></div>}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void send(f); e.target.value = ""; }} />
      </div>
      <div className="space-y-3 text-sm">
        <div className="font-medium text-[var(--ink)]">صورة المنتج</div>
        <p className="text-[var(--muted)] leading-6">تظهر في شريط المنتجات أثناء العرض، وفي بطاقات تسجيل الزيارة، وكغلاف للمنتج إذا لم يكن له بروشور. يُفضّل استخدام صورة مربعة بخلفية بيضاء.</p>
        <div className="flex gap-2"><button onClick={() => input.current?.click()} className="es-btn-accent">{p.image_available ? "تغيير الصورة" : "رفع صورة"}</button>{p.image_available && <button onClick={remove} className={`${DANGER_SM} !h-11 !rounded-2xl !px-4`}>حذف</button>}</div>
      </div>
    </div>
  );
}

function StatsTab({ p }: { p: SP }) {
  const s = p.presentations || ({} as Stats); const t = Number(s.presented || 0);
  const pc = (n: number) => t ? Math.round((Number(n) / t) * 100) : 0;
  const card = (l: string, v: string | number, sub = "") => <div className="rounded-2xl bg-[var(--surface-2)] p-4"><Stat label={l} value={v} sub={sub || undefined} size="fit" /></div>;
  const mins = Math.round(Number(p.detailing?.seconds || 0) / 60);
  return (
    <div className="space-y-5">
      <div className="text-xs text-[var(--muted)]">آخر 90 يوم</div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {card("مرات الشرح", t, s.last ? `آخر مرة ${ago(s.last)}` : "")}
        {card("أطباء عُرض عليهم", s.doctors || 0, `${s.reps || 0} مندوب`)}
        {card("العينات / الطلبات", `${p.items?.samples || 0} / ${p.items?.orders || 0}`, "قطع")}
        {card("عروض البروشور", p.detailing?.sessions || 0, `${mins} دقيقة عرض`)}
      </div>
      <div><div className="mb-2 font-medium text-[var(--ink)]">ردود فعل الأطباء</div>
        {t ? <><div className="flex h-3 overflow-hidden rounded-full bg-[var(--surface-2)]"><i className="bg-[var(--accent-strong)]" style={{ width: `${pc(s.interested)}%` }} /><i className="bg-[var(--bar)]" style={{ width: `${pc(s.neutral)}%` }} /><i className="bg-[var(--danger)]" style={{ width: `${pc(s.not_interested)}%` }} /></div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[var(--ink-soft)]">{([["var(--accent-strong)", "مهتم", s.interested], ["var(--bar)", "محايد", s.neutral], ["var(--danger)", "غير مهتم", s.not_interested]] as Array<[string, string, number]>).map(([c, l, n]) => <span key={l} className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />{l} <b className="font-medium tabular-nums text-[var(--ink)]">{pc(n)}%</b></span>)}</div></>
          : <div className="text-sm text-[var(--muted)]">لم يُسجَّل أي شرح لهذا المنتج بعد</div>}
      </div>
      {p.top_pages.length > 0 && <div><div className="mb-2 font-medium text-[var(--ink)]">أكثر صفحات البروشور التي يتوقف عندها المناديب</div>
        <div className="flex gap-3 overflow-x-auto pb-1">{p.top_pages.map((x, i) => x.brochure_id && <div key={i} className="shrink-0 text-center"><div dir="ltr"><PageThumb url={brochureUrl(x.brochure_id)} n={x.page} height={130} /></div><div className="mt-1 text-xs text-[var(--muted)]"><b className="font-medium text-[var(--ink)]">صفحة {x.page}</b> · {Math.round(x.seconds / 60) || "<1"} د</div></div>)}</div></div>}
      <div className="flex flex-wrap gap-2">
        <Link href={`/admin/reports?view=products&from=${daysAgo(89)}&to=${daysAgo(0)}`} className="es-btn-soft"><Icon name="reports" size={16} />تقرير المنتجات</Link>
      </div>
    </div>
  );
}
