"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { WorkItem, WorkSummary, WorkTab } from "@/lib/work-items";
import { REQUEST_PRIORITY_LABEL as priorityLabel } from "@/lib/request-workflow";
import { riyadhDay } from "@/lib/riyadh-day";
import { Icon } from "@/components/Icon";
import { Empty, FIELD, INK, Note, Pill, type Tone } from "@/components/ui";

type Payload = { items: WorkItem[]; summary: WorkSummary; generated_at: string };
type Chip = "all" | "overdue" | "needs_action" | "due_today" | "waiting";

const priorityTone: Record<string, Tone> = { urgent: "bad", high: "warn", normal: "ok", low: "mute" };
const PAGE = 40;

function formatDue(value: string | null) {
  if (!value) return "بدون موعد";
  return new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function WorkHubClient({ isAdmin }: { isAdmin: boolean }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<WorkTab>("mine");
  const [chip, setChip] = useState<Chip>("all");
  const [type, setType] = useState("");
  const [priority, setPriority] = useState("");
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const res = await fetch("/api/work-items", { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 401 ? "انتهت الجلسة، سجل الدخول من جديد" : "تعذر تحميل مركز العمل");
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل مركز العمل");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const today = data ? riyadhDay(data.generated_at) : "";
  const counts = useMemo(() => ({
    mine: items.filter((i) => i.needs_action).length,
    following: items.filter((i) => !i.needs_action).length,
    all: items.length,
  }), [items]);

  const visible = useMemo(() => items.filter((item) => {
    if (tab === "mine" && !item.needs_action) return false;
    if (tab === "following" && item.needs_action) return false;
    if (chip === "overdue" && !item.overdue) return false;
    if (chip === "needs_action" && !item.needs_action) return false;
    if (chip === "waiting" && item.needs_action) return false;
    if (chip === "due_today" && !(!item.overdue && item.due_at && riyadhDay(item.due_at) === today)) return false;
    if (type && item.type !== type) return false;
    if (priority && item.priority !== priority) return false;
    if (search.trim() && !`${item.title} ${item.owner_name || ""} ${item.requester_name || ""}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  }), [items, tab, chip, type, priority, search, today]);

  const simple = !isAdmin && !!data && !items.some(i => i.type === "task");
  const selected = items.find((i) => i.key === selectedKey) || null;
  const summary = data?.summary;
  const chips: { id: Chip; label: string; value?: number; tone: string }[] = [
    { id: "overdue", label: "متأخر", value: summary?.overdue, tone: INK.bad },
    { id: "needs_action", label: isAdmin ? "يحتاج قراري" : "يحتاج ردي", value: summary?.needs_action, tone: "text-[var(--ink)]" },
    { id: "due_today", label: "يستحق اليوم", value: summary?.due_today, tone: INK.warn },
    { id: "waiting", label: "بانتظار غيري", value: summary?.waiting, tone: INK.mute },
  ];

  if (error && !data) return <Note tone="bad" className="mt-5 flex flex-wrap items-center gap-3">
    {error}<button type="button" onClick={() => void load()} className="es-btn-soft !min-h-10 text-[13px]">إعادة المحاولة</button>
  </Note>;

  return <div className="mt-5 space-y-4">
    <div className="flex flex-wrap gap-2">
      {!isAdmin && <Link href="/requests?view=full" className="es-btn-accent"><Icon name="new-visit" size={18} />طلب عام آخر</Link>}
      {isAdmin && <Link href="/tasks?view=full" className="es-btn-accent"><Icon name="new-visit" size={18} />مهمة جديدة وإدارة المهام</Link>}
    </div>
    {/* a rep with no tasks sees his requests only: no task counters or filters */}
    {simple && items.length > 0 && <h2 className="es-card-title px-1">متابعة طلباتي</h2>}
    {!simple && <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {chips.map((c) => <button key={c.id} type="button" onClick={() => { setChip(chip === c.id ? "all" : c.id); setTab("all"); setLimit(PAGE); }}
        aria-pressed={chip === c.id}
        className={`es-card min-h-[84px] !p-4 text-right transition hover:bg-[var(--surface-2)] ${chip === c.id ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
        <div className="text-[12px] text-[var(--muted)]">{c.label}</div>
        <div className={`es-num es-num-md mt-1 ${c.tone}`}>{loading && !data ? "…" : (c.value ?? 0)}</div>
      </button>)}
    </div>

    <div className="flex flex-wrap items-center gap-2">
      {([["mine", "عليّ"], ["following", "أتابعه"], ["all", "الكل"]] as [WorkTab, string][]).map(([id, label]) =>
        <button key={id} type="button" onClick={() => { setTab(id); setChip("all"); setLimit(PAGE); }} aria-pressed={tab === id && chip === "all"}
          className="es-tabpill !h-11">
          {label} <span className="tabular-nums text-[var(--muted)]">{counts[id]}</span>
        </button>)}
      <input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} placeholder="بحث بالعنوان أو الاسم"
        className={`${FIELD} !w-auto min-w-[160px] flex-1`} aria-label="بحث" />
      <select value={type} onChange={(e) => { setType(e.target.value); setLimit(PAGE); }} aria-label="النوع" className={`${FIELD} !w-auto`}>
        <option value="">كل الأنواع</option><option value="request">الطلبات</option><option value="task">المهام</option>
      </select>
      <select value={priority} onChange={(e) => { setPriority(e.target.value); setLimit(PAGE); }} aria-label="الأولوية" className={`${FIELD} !w-auto`}>
        <option value="">كل الأولويات</option>{Object.entries(priorityLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <button type="button" onClick={() => void load()} disabled={loading} className="es-btn-soft text-[13px]"><Icon name="repeat" size={16} />{loading ? "جارٍ التحديث…" : "تحديث"}</button>
    </div></>}
    {error && data && <Note tone="bad">{error}. البيانات المعروضة قد لا تكون محدثة.</Note>}

    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section aria-label="قائمة العمل" className="space-y-2">
        {!loading && visible.length === 0 && !simple && <div className="es-card"><Empty icon={items.length === 0 ? "check" : "filter"} title={items.length === 0 ? "لا يوجد عمل مفتوح. كل شيء منجز، ويمكنك متابعة الزيارات أو مراجعة الخطط." : "لا توجد بنود مطابقة. غيّر الفلاتر لعرض بنود أخرى."}>
          {items.length === 0 && <Link href={isAdmin ? "/admin/reps" : "/doctors"} className="es-btn-soft text-[13px]">{isAdmin ? "مراجعة المناديب" : "فتح الأطباء والعيادات"}</Link>}
        </Empty></div>}
        {visible.slice(0, limit).map((item) => <button key={item.key} type="button" onClick={() => setSelectedKey(item.key)} aria-pressed={selectedKey === item.key}
          className={`es-card block w-full !p-4 text-right transition hover:bg-[var(--surface-2)] ${selectedKey === item.key ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill><Icon name={item.type === "request" ? "requests" : "tasks"} size={12} />{item.type === "request" ? "طلب" : "مهمة"}</Pill>
            <Pill tone={priorityTone[item.priority] ?? "mute"}>{priorityLabel[item.priority]}</Pill>
            <Pill>{item.status_label}</Pill>
            {item.overdue && <Pill tone="bad">متأخر</Pill>}
            {item.needs_action && <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--accent-ink)]">يحتاج إجراء</span>}
            {item.unread > 0 && <span className="es-bellcount" aria-label={`${item.unread} تنبيه غير مقروء`}>{item.unread}</span>}
          </div>
          <div className="mt-2 text-[15px] font-semibold text-[var(--ink)]">{item.title}</div>
          <div className="mt-1 text-xs text-[var(--muted)]">الموعد: {formatDue(item.due_at)}{isAdmin && item.requester_name ? ` · ${item.requester_name}` : ""}{item.owner_name ? ` · المسؤول: ${item.owner_name}` : ""}</div>
        </button>)}
        {visible.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE)} className="es-btn-soft w-full text-[13px]">عرض المزيد ({visible.length - limit})</button>}
      </section>

      <aside aria-label="تفاصيل البند" className={`${selected ? "fixed inset-0 z-[60] overflow-auto bg-[var(--page)] p-5 lg:static lg:z-auto lg:rounded-[24px] lg:bg-[var(--surface)]" : "hidden lg:block lg:rounded-[24px] lg:bg-[var(--surface)]"} lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start`}>
        {!selected ? <div className="p-6 text-center text-sm text-[var(--muted)]">اختر بندًا من القائمة لعرض تفاصيله وفتحه.</div> : <div className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[12px] text-[var(--muted)]">{selected.type === "request" ? "طلب" : "مهمة"}</div>
            <button type="button" onClick={() => setSelectedKey(null)} aria-label="إغلاق" className="es-iconbtn lg:hidden"><Icon name="x" size={18} /></button>
          </div>
          <h2 className="text-[19px] font-semibold text-[var(--ink)]">{selected.title}</h2>
          <dl className="grid grid-cols-2 gap-3 text-sm text-[var(--ink)]">
            <div><dt className="text-xs text-[var(--muted)]">الحالة</dt><dd className="font-medium">{selected.status_label}</dd></div>
            <div><dt className="text-xs text-[var(--muted)]">الأولوية</dt><dd className="font-medium">{priorityLabel[selected.priority]}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-[var(--muted)]">الموعد (توقيت الرياض)</dt><dd className={`font-medium ${selected.overdue ? INK.bad : ""}`}>{formatDue(selected.due_at)}{selected.overdue ? " · متأخر" : ""}</dd></div>
            {selected.requester_name && <div><dt className="text-xs text-[var(--muted)]">{selected.type === "request" ? "مقدم الطلب" : "أنشأها"}</dt><dd className="font-medium">{selected.requester_name}</dd></div>}
            {selected.owner_name && <div><dt className="text-xs text-[var(--muted)]">المسؤول</dt><dd className="font-medium">{selected.owner_name}</dd></div>}
            {selected.unread > 0 && <div className="col-span-2"><dt className="text-xs text-[var(--muted)]">تنبيهات غير مقروءة</dt><dd className="font-medium">{selected.unread}</dd></div>}
          </dl>
          <div className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm text-[var(--ink-soft)]">{selected.needs_action ? "هذا البند ينتظر إجراءً منك." : "لا يوجد إجراء مطلوب منك حاليًا؛ تابع الحالة."}</div>
          <Link href={selected.href} className="es-btn-accent w-full">
            {selected.type === "request" ? "فتح الطلب والرد والتعليقات" : "فتح المهام"}
          </Link>
        </div>}
      </aside>
    </div>
  </div>;
}
