"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { GlyphIcon, Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import Sheet, { Field, FailBox, fieldCls, btnPrimary, btnSoft } from "@/components/Sheet";
import { UndoProvider, useUndo } from "@/components/UndoToast";
import type { Group } from "@/lib/admin-dashboard";

type Item = Group["items"][number];

const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };

/** Decide one item through the module's own endpoint (each one checks the viewer's permissions again). */
async function decide(group: string, id: string, ok: boolean, note = ""): Promise<string | null> {
  const json = { "content-type": "application/json" };
  let r: Response | null;
  if (group === "plans") r = await fetch(`/api/plans/${id}`, { method: "PATCH", headers: json, body: JSON.stringify({ status: ok ? "approved" : "rejected", admin_note: note }) }).catch(() => null);
  else if (group === "samples") r = await fetch(`/api/admin/orders/${id}`, { method: "PATCH", headers: json, body: JSON.stringify({ status: ok ? "approved" : "rejected", note }) }).catch(() => null);
  else if (group === "expenses") r = await fetch("/api/admin/expenses/review", { method: "POST", headers: json, body: JSON.stringify({ ids: [id], action: ok ? "approve" : "reject", note }) }).catch(() => null);
  else if (group === "hr") { const fd = new FormData(); fd.set("action", ok ? "approve" : "reject"); if (note) fd.set("note", note); r = await fetch(`/api/hr-requests/${id}`, { method: "PATCH", body: fd }).catch(() => null); }
  else return "غير مدعوم";
  if (!r) return "انقطع الاتصال. ما كتبته لا يزال محفوظًا، حاول مرة أخرى.";
  if (r.ok) return null;
  const j = await r.json().catch(() => null); return j?.error || "تعذر الحفظ، حاول مرة أخرى";
}
const NO: Record<string, string> = { plans: "رفض الخطة", samples: "رفض", expenses: "رفض", hr: "رفض" };
const YES: Record<string, string> = { plans: "اعتماد الخطة", samples: "اعتماد", expenses: "اعتماد المصروف", hr: "موافقة" };

/** One item decided in a popup: summary, optional note (required to reject), approve / reject. Bigger work opens its page. */
function DecisionPopup({ g, it, onClose, onDone }: { g: Group; it: Item; onClose: () => void; onDone: (ok: boolean) => void }) {
  const [note, setNote] = useState(""); const [busy, setBusy] = useState<"" | "yes" | "no">(""); const [err, setErr] = useState(""); const [fail, setFail] = useState("");
  const go = async (ok: boolean) => {
    if (busy) return; if (!ok && note.trim().length < 3) { setErr("اكتب السبب ليصل إلى صاحب الطلب"); return; }
    setErr(""); setFail(""); setBusy(ok ? "yes" : "no"); const e = await decide(g.key, it.id, ok, note.trim()); setBusy("");
    if (e) { setFail(e); return; } onDone(ok);
  };
  return <Sheet title={g.label} onClose={onClose} footer={<>
    <button type="button" disabled={!!busy} className={`${btnPrimary} flex-1`} onClick={() => void go(true)}>{busy === "yes" ? "جارٍ الحفظ…" : YES[g.key]}</button>
    <button type="button" disabled={!!busy} className={btnSoft} onClick={() => void go(false)}>{busy === "no" ? "جارٍ الإرسال…" : NO[g.key]}</button></>}>
    <div className="rounded-2xl bg-[var(--accent-soft)] p-4"><b className="block text-[15px] text-[var(--ink)]" dir="auto">{it.title}</b>
      <p className="mt-1 text-[12.5px] text-[var(--muted)]">{it.owner ? `${it.owner}، ` : ""}{rel(it.at)}</p></div>
    <div className="mt-4"><Field label="ملاحظة" error={err} hint="اختيارية عند الموافقة، وإلزامية عند الرفض">
      <textarea value={note} onChange={e => { setNote(e.target.value); setErr(""); }} aria-invalid={!!err} rows={3} maxLength={1000} className={fieldCls} /></Field></div>
    <FailBox text={fail} />
    <Link href={it.href} className="mt-4 inline-flex min-h-10 items-center text-[13.5px] font-semibold text-[var(--accent-text)]">فتح التفاصيل كاملة ‹</Link>
  </Sheet>;
}

/** One group's rows, with a select mode: tick several plans / orders / expenses / employee requests and approve them together. */
function GroupList({ g, onDone }: { g: Group; onDone: () => void }) {
  const toast = useToast();
  const undo = useUndo();
  const [sel, setSel] = useState<string[]>([]); const [mode, setMode] = useState(false); const [busy, setBusy] = useState(false); const [all, setAll] = useState(false);
  const [pop, setPop] = useState<Item | null>(null); const [gone, setGone] = useState<string[]>([]);
  const bulkable = g.items.filter(i => i.bulk);
  const items = mode || all ? g.items : g.items.slice(0, 8);
  async function run() {
    setBusy(true); let ok = 0; const errs: string[] = [];
    for (const id of sel) { const e = await decide(g.key, id, true); if (e) errs.push(e); else ok++; }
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
    {!mode && g.items.length > 8 && <button type="button" onClick={() => setAll(!all)} className="block w-full px-5 py-2.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{all ? "أقل" : `+ ${g.items.length - 8} أخرى`}</button>}
    {pop && <DecisionPopup g={g} it={pop} onClose={() => setPop(null)} onDone={ok => { const x = pop; setPop(null); setGone(v => [...v, x.id]); undo({ text: ok ? `تم: ${YES[g.key]} — ${x.title}` : `تم إرسال ${NO[g.key]} إلى ${x.owner || "صاحب الطلب"}` }); setTimeout(onDone, 260); }} />}
    {g.count > g.items.length && (mode || all) && <Link href={g.href} className="block px-5 py-2.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">+ {g.count - g.items.length} في الصفحة ‹</Link>}
  </div>;
}

/**
 * «القرارات المعلقة»: the owner's one decisions queue (on /work). Every pending kind from lib/admin-dashboard `inbox`,
 * decided in place where the module allows it, otherwise opened on its page. The home shows only its counts.
 * The sales manager gets the groups his scope allows; the server filters them (lib/admin-pending `groupsFor`).
 */
export default function DecisionsQueue() { return <UndoProvider><Queue /></UndoProvider>; }

function Queue() {
  const [groups, setGroups] = useState<Group[] | null>(null); const [err, setErr] = useState(false); const [key, setKey] = useState("");
  const load = useCallback(async () => {
    try { const r = await fetch("/api/admin/decisions", { cache: "no-store" }); if (!r.ok) throw 0; const j = await r.json() as { groups: Group[] }; setGroups(j.groups); setErr(false); }
    catch { setErr(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (groups && !groups.some(x => x.key === key)) setKey(groups[0]?.key || ""); }, [groups, key]);
  const total = groups?.reduce((s, x) => s + x.count, 0) ?? 0;
  const g = groups?.find(x => x.key === key);
  return <section id="decisions" aria-labelledby="decisions-h" className="scroll-mt-24 overflow-hidden rounded-[24px] bg-[var(--surface)]">
    <div className="flex items-center justify-between gap-2 p-5 pb-3 sm:px-6">
      <div className="flex items-center gap-2"><h2 id="decisions-h" className="es-card-title">القرارات المعلقة</h2>{groups && <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-ink)]">{total}</span>}</div>
      {g && <Link href={g.href} className="text-xs font-semibold text-[var(--accent-text)]">صفحة {g.label} ‹</Link>}
    </div>
    {err && !groups && <div role="alert" className="mx-5 mb-5 rounded-xl bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] p-4 text-sm text-[var(--danger)]">تعذر تحميل القرارات المعلقة، ولم تُحمّل الأعداد.
      <button type="button" onClick={() => void load()} className="mr-2 font-semibold underline">إعادة المحاولة</button></div>}
    {!groups && !err && <div className="es-shimmer mx-5 mb-5 h-40 rounded-2xl" />}
    {groups && !groups.length && <p className="px-5 pb-5 text-sm text-[var(--accent-text)] sm:px-6">لا يوجد ما ينتظر قرارك ✓</p>}
    {groups && groups.length > 0 && <>
      <div className="es-tabs px-5 pb-3 sm:px-6">{groups.map(x => <button key={x.key} type="button" onClick={() => setKey(x.key)} aria-pressed={key === x.key} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]"><GlyphIcon g={x.icon} size={14} />{x.label}<span className="rounded-full bg-[var(--surface)] px-1.5 text-[10.5px]">{x.count}</span></button>)}</div>
      {g && <GroupList key={g.key} g={g} onDone={() => void load()} />}
    </>}
  </section>;
}
