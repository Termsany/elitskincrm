"use client";
import Link from "next/link";
import { useState } from "react";
import { GlyphIcon, Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import Sheet, { Field, FailBox, fieldCls, btnPrimary, btnSoft, btnGhost } from "@/components/Sheet";
import { useUndo } from "@/components/UndoToast";
import type { Gap } from "@/lib/data-gaps";

const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };

/** "بيانات ناقصة": setup gaps with a link to fix each, and one-tap deactivate for unused admin accounts. */
export function GapsCard({ gaps, onDone }: { gaps: Gap[]; onDone: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState<{ id: string; name: string } | null>(null);
  if (!gaps.length) return null;
  const tone = { red: "bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] text-[var(--danger)]", amber: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]", blue: "bg-[var(--accent-soft)] text-[var(--accent-text)]" };
  const shown = open ? gaps : gaps.slice(0, 3);
  async function off(id: string, name: string) {
    setBusy(id);
    const r = await fetch(`/api/admin/users/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ active: false }) });
    const j = await r.json().catch(() => null); setBusy("");
    if (!r.ok) toast(j?.error || "تعذر الإيقاف", "error"); else { setAsk(null); toast(`تم إيقاف حساب ${name}`, "success"); onDone(); }
  }
  return <section className="es-card-in rounded-[28px] bg-[var(--surface)] p-4 sm:p-5" aria-labelledby="gaps-h">
    {ask && <Sheet title={`إيقاف حساب ${ask.name}`} onClose={() => setAsk(null)} footer={<><button type="button" disabled={!!busy} className={`${btnPrimary} flex-1`} onClick={() => void off(ask.id, ask.name)}>{busy ? "جارٍ الإيقاف…" : "إيقاف الحساب"}</button><button type="button" className={btnGhost} onClick={() => setAsk(null)}>إلغاء</button></>}>
      <p className="text-[14px] leading-7 text-[var(--ink-soft)]">لن يتمكن من الدخول إلى البرنامج، وستبقى جميع سجلاته محفوظة. يمكنك إعادة تفعيله في أي وقت من صفحة المناديب.</p></Sheet>}
    <div className="mb-2 flex items-center justify-between"><div className="flex items-center gap-2"><h2 id="gaps-h" className="text-lg font-semibold text-[var(--ink)]">بيانات ناقصة</h2><span className="rounded-full bg-[var(--danger)] px-2 py-0.5 text-xs font-semibold text-[var(--surface)]">{gaps.length}</span></div>
      <span className="text-[11px] text-[var(--muted)]">أكملها لتكون الأرقام دقيقة</span></div>
    <ul className="space-y-2">{shown.map((gp, i) => <li key={gp.key} style={{ animationDelay: `${i * 60}ms` }} className="es-card-in flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--surface-2)] p-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone[gp.tone]}`}><Icon name={gp.tone === "red" ? "alert" : gp.tone === "amber" ? "warn" : "sparkle"} size={17} /></span>
      <div className="min-w-0 flex-1"><b className="text-sm text-[var(--ink)]">{gp.title}</b><div className="text-[11.5px] text-[var(--muted)]">{gp.text}{gp.names?.length ? ` — ${gp.names.join("، ")}` : ""}</div>
        {gp.deactivate && <div className="mt-1.5 flex flex-wrap gap-1.5">{gp.deactivate.map(u => <button key={u.id} type="button" disabled={busy === u.id} onClick={() => setAsk({ id: u.id, name: u.name })} className="rounded-lg bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--danger)] hover:bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] disabled:opacity-60" title={u.email}>إيقاف {u.name}</button>)}</div>}</div>
      {!gp.deactivate && <Link href={gp.href} className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition ">إكمال ‹</Link>}
    </li>)}</ul>
    {gaps.length > 3 && <button type="button" onClick={() => setOpen(!open)} className="mt-2 w-full text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{open ? "أقل" : `+ ${gaps.length - 3} أخرى`}</button>}
  </section>;
}

type Item = { id: string; title: string; owner: string | null; at: string; href: string; bulk?: boolean };
type Group = { key: string; label: string; icon: string; href: string; count: number; items: Item[]; bulk?: boolean };

/** Approve one inbox item through the module's own endpoint. */
async function decide(group: string, id: string, ok: boolean, note = ""): Promise<string | null> {
  const json = { "content-type": "application/json" };
  let r: Response | null;
  if (group === "plans") r = await fetch(`/api/plans/${id}`, { method: "PATCH", headers: json, body: JSON.stringify({ status: ok ? "approved" : "needs_revision", admin_note: note }) }).catch(() => null);
  else if (group === "samples") r = await fetch(`/api/admin/orders/${id}`, { method: "PATCH", headers: json, body: JSON.stringify({ status: ok ? "approved" : "rejected", note }) }).catch(() => null);
  else if (group === "expenses") r = await fetch("/api/admin/expenses/review", { method: "POST", headers: json, body: JSON.stringify({ ids: [id], action: ok ? "approve" : "reject", note }) }).catch(() => null);
  else if (group === "hr") { const fd = new FormData(); fd.set("action", ok ? "approve" : "reject"); if (note) fd.set("note", note); r = await fetch(`/api/hr-requests/${id}`, { method: "PATCH", body: fd }).catch(() => null); }
  else return "غير مدعوم";
  if (!r) return "انقطع الاتصال. ما كتبته لا يزال محفوظًا، حاول مرة أخرى.";
  if (r.ok) return null;
  const j = await r.json().catch(() => null); return j?.error || "تعذر الحفظ، حاول مرة أخرى";
}
const approveOne = (group: string, id: string) => decide(group, id, true);
const NO: Record<string, string> = { plans: "طلب تعديل", samples: "رفض", expenses: "رفض", hr: "رفض" };
const YES: Record<string, string> = { plans: "اعتماد الخطة", samples: "اعتماد", expenses: "اعتماد المصروف", hr: "موافقة" };

/** One inbox item decided in a popup: summary, optional note (required to reject), approve / reject. Bigger work opens its page. */
function DecisionPopup({ g, it, onClose, onDone }: { g: Group; it: Item; onClose: () => void; onDone: (ok: boolean) => void }) {
  const [note, setNote] = useState(""); const [busy, setBusy] = useState<"" | "yes" | "no">(""); const [err, setErr] = useState(""); const [fail, setFail] = useState("");
  const go = async (ok: boolean) => {
    if (busy) return; if (!ok && note.trim().length < 3) { setErr(g.key === "plans" ? "اكتب للمندوب ما المطلوب تعديله" : "اكتب السبب ليصل إلى صاحب الطلب"); return; }
    setErr(""); setFail(""); setBusy(ok ? "yes" : "no"); const e = await decide(g.key, it.id, ok, note.trim()); setBusy("");
    if (e) { setFail(e); return; } onDone(ok);
  };
  return <Sheet title={g.label} onClose={onClose} footer={<>
    <button type="button" disabled={!!busy} className={`${btnPrimary} flex-1`} onClick={() => void go(true)}>{busy === "yes" ? "جارٍ الحفظ…" : YES[g.key]}</button>
    <button type="button" disabled={!!busy} className={btnSoft} onClick={() => void go(false)}>{busy === "no" ? "جارٍ الإرسال…" : NO[g.key]}</button></>}>
    <div className="rounded-2xl bg-[var(--accent-soft)] p-4"><b className="block text-[15px] text-[var(--ink)]" dir="auto">{it.title}</b>
      <p className="mt-1 text-[12.5px] text-[var(--muted)]">{it.owner ? `${it.owner}، ` : ""}{rel(it.at)}</p></div>
    <div className="mt-4"><Field label="ملاحظة" error={err} hint="اختيارية عند الموافقة، وإلزامية عند الرفض أو طلب التعديل">
      <textarea value={note} onChange={e => { setNote(e.target.value); setErr(""); }} aria-invalid={!!err} rows={3} maxLength={1000} className={fieldCls} /></Field></div>
    <FailBox text={fail} />
    <Link href={it.href} className="mt-4 inline-flex min-h-10 items-center text-[13.5px] font-semibold text-[var(--accent-text)]">فتح التفاصيل كاملة ‹</Link>
  </Sheet>;
}

/** Inbox rows with a select mode: tick several plans / samples / expenses / employee requests and approve them together. */
export function InboxList({ g, onDone }: { g: Group; onDone: () => void }) {
  const toast = useToast();
  const undo = useUndo();
  const [sel, setSel] = useState<string[]>([]); const [mode, setMode] = useState(false); const [busy, setBusy] = useState(false); const [all, setAll] = useState(false);
  const [pop, setPop] = useState<Item | null>(null); const [gone, setGone] = useState<string[]>([]);
  const bulkable = g.items.filter(i => i.bulk);
  const items = mode || all ? g.items : g.items.slice(0, 5);
  async function run() {
    setBusy(true); let ok = 0; const errs: string[] = [];
    for (const id of sel) { const e = await approveOne(g.key, id); if (e) errs.push(e); else ok++; }
    setBusy(false); setSel([]); setMode(false);
    if (ok) toast(`تم اعتماد ${ok} ${ok === 1 ? "بند" : "بنود"}`, "success");
    if (errs.length) toast(`${errs.length} لم تُعتمد: ${errs[0]}`, "error");
    onDone();
  }
  return <div className="border-t border-[var(--border)]">
    {g.bulk && bulkable.length > 1 && <div className="flex items-center justify-between gap-2 bg-[var(--surface-2)] px-5 py-2 text-xs">
      {mode ? <>
        <label className="flex cursor-pointer items-center gap-2 font-semibold"><input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={sel.length === bulkable.length} onChange={e => setSel(e.target.checked ? bulkable.map(i => i.id) : [])} />تحديد الكل ({bulkable.length})</label>
        <div className="flex gap-1.5"><button type="button" onClick={() => { setMode(false); setSel([]); }} className="rounded-lg px-2.5 py-1.5 font-semibold text-[var(--muted)]">إلغاء</button>
          <button type="button" disabled={!sel.length || busy} onClick={() => void run()} className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-strong)] px-3 py-1.5 font-semibold text-[var(--accent-ink)] disabled:opacity-50">{!busy && <Icon name="check" size={13} />}{busy ? "جارٍ الاعتماد…" : `اعتماد المحدد (${sel.length})`}</button></div>
      </> : <><span className="text-[var(--muted)]">اعتماد جماعي</span><button type="button" onClick={() => setMode(true)} className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface)] px-3 py-1.5 font-semibold text-[var(--ink)]"><Icon name="check" size={13} />اختيار</button></>}
    </div>}
    <div className="divide-y divide-[var(--border)]">{items.map(it => {
      const row = <><GlyphIcon g={g.icon} chip size={18} box={36} />
        <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold text-[var(--ink)]" dir="auto">{it.title}</div><div className="text-[11px] text-[var(--muted)]">{it.owner ? `${it.owner} · ` : ""}{rel(it.at)}</div></div></>;
      if (mode) return <label key={it.id} className={`flex cursor-pointer items-center gap-3 px-5 py-3 transition ${sel.includes(it.id) ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-3)]/50"} ${it.bulk ? "" : "opacity-50"}`}>
        <input type="checkbox" disabled={!it.bulk} className="h-4 w-4 accent-[var(--accent-strong)]" checked={sel.includes(it.id)} onChange={e => setSel(s => e.target.checked ? [...s, it.id] : s.filter(x => x !== it.id))} />{row}</label>;
      if (it.bulk && YES[g.key]) return <button key={it.id} type="button" onClick={() => setPop(it)} className={`group flex w-full items-center gap-3 px-5 py-3 text-right transition-all duration-200 hover:bg-[var(--surface-3)] ${gone.includes(it.id) ? "max-h-0 overflow-hidden py-0 opacity-0" : "max-h-24"}`}>{row}
        <span className="shrink-0 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)]">قرار</span></button>;
      return <Link key={it.id} href={it.href} className="group flex items-center gap-3 px-5 py-3 transition hover:bg-[var(--surface-3)]">{row}
        <span className="shrink-0 text-[11px] font-semibold text-[var(--muted)]">فتح ‹</span></Link>;
    })}</div>
    {!mode && g.items.length > 5 && <button type="button" onClick={() => setAll(!all)} className="block w-full px-5 py-2.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{all ? "أقل" : `+ ${g.items.length - 5} أخرى`}</button>}
    {pop && <DecisionPopup g={g} it={pop} onClose={() => setPop(null)} onDone={ok => { const x = pop; setPop(null); setGone(v => [...v, x.id]); undo({ text: ok ? `تم: ${YES[g.key]} — ${x.title}` : `تم إرسال ${NO[g.key]} إلى ${x.owner || "صاحب الطلب"}` }); setTimeout(onDone, 260); }} />}
    {g.count > g.items.length && (mode || all) && <Link href={g.href} className="block px-5 py-2.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">+ {g.count - g.items.length} في الصفحة ‹</Link>}
  </div>;
}
