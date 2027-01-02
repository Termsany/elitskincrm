"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { dayName, daySummary, fmtMoney, leftText, onPace, share, TAG, type Money, type StatusData, type StatusVisit } from "@/lib/status-core";
import { Icon } from "@/components/Icon";
import { dayReport } from "./status-report";
import { startOrb } from "./orb";
import "./status.css";

const REFRESH_MS = 60_000, SHOW_MS = 4200;
const pc = (v: number) => `${Math.round(v * 100)}%`;
const clock = (iso: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const Play = ({ on }: { on: boolean }) => <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">{on ? <rect x="3" y="3" width="10" height="10" rx="2.5" /> : <path d="M4.5 2.9v10.2c0 .8.9 1.3 1.6.8l7.4-5.1c.6-.4.6-1.2 0-1.6L6.1 2.1c-.7-.5-1.6 0-1.6.8z" />}</svg>;
type Open = { kind: "rep"; rep: string; day: string } | { kind: "ask"; key: string; day: string } | null;

/** «Status»: the team's sales against target around a beating orb, and the visits against the plan, day by day. */
export function Status({ canReport }: { canReport: boolean }) {
  const [data, setData] = useState<StatusData | null>(null);
  const [failed, setFailed] = useState(false);
  const [per, setPer] = useState<"m" | "y">("m");
  const [sel, setSel] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [night, setNight] = useState(false);
  const [show, setShow] = useState(false);
  const [toast, setToast] = useState("");
  const [note, setNote] = useState("");
  const root = useRef<HTMLDivElement>(null), dlg = useRef<HTMLDialogElement>(null);
  const orb = useRef<ReturnType<typeof startOrb> | null>(null);
  const before = useRef<StatusData | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/status", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json()); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);

  // what is new since the last read: sales from Daftra, and visits the reps recorded
  useEffect(() => {
    const old = before.current; before.current = data;
    if (!old || !data) return;
    const known = new Set(old.days.flatMap(d => d.visits.map(v => v.id))), fresh = data.days[0]?.visits.filter(v => v.id && !known.has(v.id)) ?? [];
    const grew = data.reps.find(r => r.m.sales > (old.reps.find(x => x.id === r.id)?.m.sales ?? r.m.sales) + .5);
    if (grew) { setToast(`مبيعات جديدة من دفترة لحساب ${grew.name}`); orb.current?.drop(grew.id); }
    else if (fresh.length) { setToast(`زيارة جديدة: ${data.reps.find(r => r.id === fresh[0].rep)?.name ?? ""} عند ${fresh[0].doctor}`); orb.current?.ripple(); }
  }, [data]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);

  const ready = !!data;
  useEffect(() => {
    if (!ready || !root.current) return;
    orb.current = startOrb(root.current);
    return () => { orb.current?.stop(); orb.current = null; };
  }, [ready]);
  useEffect(() => { orb.current?.measure(); }, [data, per, day]);

  // night is the app's dark theme, on this page only (as on the home)
  useEffect(() => { const h = document.documentElement; if (night) h.dataset.theme = "dark"; else delete h.dataset.theme; return () => { delete h.dataset.theme; }; }, [night]);

  // show mode: full screen, one card after another
  const ids = data ? [...data.reps.map(r => r.id), ...data.products.map(p => p.id)].join(",") : "";
  useEffect(() => {
    if (!show) return;
    const list = [...ids.split(",").filter(Boolean), ""]; let i = 0;
    const t = setInterval(() => { setSel(list[i++ % list.length] || null); }, SHOW_MS);
    const left = () => { if (!document.fullscreenElement) setShow(false); };
    document.addEventListener("fullscreenchange", left);
    return () => { clearInterval(t); document.removeEventListener("fullscreenchange", left); };
  }, [show, ids]);
  const toggleShow = () => {
    if (show) { setShow(false); setSel(null); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
    else { setShow(true); root.current?.requestFullscreen?.().catch(() => {}); }
  };

  useEffect(() => { const g = dlg.current; if (!g) return; if (open && !g.open) g.showModal(); if (!open && g.open) g.close(); setNote(""); }, [open]);

  if (!data) return <div className="st st-wait" role="status">{failed ? <>تعذّر تحميل الشاشة. <button type="button" onClick={load}>حاول مرة أخرى</button></> : "بنجهّز الأرقام…"}</div>;

  const shownDay = data.days.find(d => d.d === day) ?? data.days[0];
  const first = data.days[0], isToday = first?.d === data.today;
  const dayLabel = isToday ? "اليوم" : first ? dayName(first.d, { weekday: "long" }) : "";
  const period = per === "m" ? dayName(`${data.today.slice(0, 7)}-15`, { month: "long" }) : data.today.slice(0, 4);
  const total = data.total[per];
  const rest = (x: Money) => {
    const left = Math.max(0, x.target - x.sales), n = per === "m" ? data.workday.left : data.workday.monthsLeft;
    if (!x.target) return "لا يوجد هدف مسجّل لهذه الفترة.";
    if (!left) return "اكتمل الهدف.";
    return n ? `الوصول للهدف يحتاج ${fmtMoney(left / n)} ريال ${per === "m" ? "كل يوم عمل" : "كل شهر"}.` : `باقي ${fmtMoney(left)} ريال، ولا أيام عمل متبقية في الشهر.`;
  };
  const rep = data.reps.find(r => r.id === sel), product = data.products.find(p => p.id === sel);
  const focus: Money = rep ? rep[per] : product ? product[per] : total;
  const todayOf = (id?: string) => {
    const c = id ? first?.reps[id] : undefined;
    const all = Object.values(first?.reps ?? {});
    return c ? `${c.done} من ${c.planned}` : `${all.reduce((a, x) => a + x.done, 0)} من ${all.reduce((a, x) => a + x.planned, 0)}`;
  };
  const behind = data.reps.filter(r => !onPace(r[per])).map(r => r.name);
  const late = data.products.filter(p => !onPace(p[per])).length;

  const asks = shownDay?.visits.filter(v => v.ask) ?? [];
  const repName = (id: string) => data.reps.find(r => r.id === id)?.name ?? "";
  const past = !!shownDay && shownDay.d < data.today;

  // the 30-day pulse: one beat a day, today on the left as the screen reads right to left
  const W = 500, step = W / 30, max = Math.max(1, ...data.pulse);
  let line = `M${W} 42`;
  data.pulse.forEach((v, i) => {
    const x = W - i * step, h = Math.max(0, v) / max * 36;
    line += `L${x - step * .3} 42${v > 0 ? `L${x - step * .4} 46L${x - step * .52} ${42 - h}L${x - step * .64} ${44 + h * .25}L${x - step * .74} 42` : ""}L${x - step} 42`;
  });

  const openRep = open?.kind === "rep" ? data.days.find(d => d.d === open.day) : undefined;
  const openList = open?.kind === "rep" ? openRep?.visits.filter(v => v.rep === open.rep) ?? [] : [];
  const openAsk = open?.kind === "ask" ? data.days.find(d => d.d === open.day)?.visits.find(v => v.key === open.key) : undefined;
  const download = async () => {
    if (open?.kind !== "rep" || !openRep) return;
    setNote("جارٍ تجهيز التقرير…");
    try {
      const blob = await dayReport(repName(open.rep), open.day, data.today, openRep.reps[open.rep], openList);
      const a = document.createElement("a"), url = URL.createObjectURL(blob), name = `تقرير زيارات ${repName(open.rep)} ${open.day}.pdf`;
      const file = new File([blob], name, { type: blob.type });
      if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else { a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setNote("اتجهّز التقرير.");
    } catch (e) { setNote((e as Error).name === "AbortError" ? "" : "لم يتم التحميل. اضغط الزر مرة أخرى."); }
  };

  const card = (v: StatusVisit) => <li key={v.key}>
    <div className="st-vh"><b><bdi>{v.doctor}</bdi></b><span className={`st-tag ${TAG[v.state]}`}>{v.stateText}</span></div>
    <small>{[v.clinic, v.city].filter(Boolean).join("، ")}{v.at ? `، الساعة ${v.at}` : ""}</small>
    {v.id && <p>{v.note || "لم يكتب المندوب ملاحظات."}</p>}
    {(v.outcome || v.nextDay) && <small>{v.outcome && `النتيجة: ${v.outcome}`}{v.outcome && v.nextDay ? "، " : ""}{v.nextDay && `المتابعة القادمة: ${dayName(v.nextDay)}`}{v.nextNote ? ` (${v.nextNote})` : ""}</small>}
    {v.ask && <em>طلب الطبيب: {v.ask}</em>}
    {v.id && <Link href={`/visits?visit=${v.id}`} className="st-more">افتح الزيارة كاملة</Link>}
  </li>;

  return <div className={`st${sel ? " st-dim" : ""}`} ref={root} data-level={share(focus)} data-need={focus.target ? focus.due / focus.target : 0} data-dim={rep ? rep.id : product ? "-" : ""}>
    <canvas aria-hidden="true" />
    <header className="st-top">
      <div className="st-hd" aria-live="polite">
        <h1>{!total.target ? `مبيعات ${period}: ${fmtMoney(total.sales)} ريال` : total.sales >= total.target ? `حققنا هدف ${period}` : `وصلنا ${pc(share(total))} من هدف ${period}، والباقي ${fmtMoney(total.target - total.sales)} ريال`}</h1>
        <p><i className="st-live" />{data.daftraAt ? `آخر تحديث من دفترة: ${clock(data.daftraAt)}` : "لم تُقرأ دفترة بعد"}{per !== "m" ? "" : data.workday.no ? `، يوم العمل ${data.workday.no} من ${data.workday.all}` : `، أيام العمل لم تبدأ بعد (${data.workday.all} يوم)`}{failed ? "، تعذّر التحديث الأخير" : ""}</p>
      </div>
      <div className="st-ctl">
        <div className="st-seg" role="group" aria-label="الفترة" data-at={per}>
          <button type="button" aria-pressed={per === "m"} onClick={() => setPer("m")}>هذا الشهر</button>
          <button type="button" aria-pressed={per === "y"} onClick={() => setPer("y")}>السنة</button>
        </div>
        <button type="button" className="st-tb" aria-pressed={night} onClick={() => setNight(!night)}><Icon name={night ? "sun" : "moon"} size={18} />{night ? "نهاري" : "ليلي"}</button>
        <button type="button" className="st-tb" aria-pressed={show} onClick={toggleShow}><Play on={show} />{show ? "إيقاف العرض" : "تشغيل العرض"}</button>
      </div>
    </header>

    <div className="st-main">
      <section className={`st-rack${data.reps.length <= 2 ? " one" : ""}`} aria-label="المناديب">
        <h2>المناديب</h2>
        {data.reps.map(r => {
          const x = r[per], ok = onPace(x);
          return <button key={r.id} type="button" className={`st-card ${ok ? "st-good" : "st-late"}`} data-card={r.id} data-level={share(x)} aria-pressed={sel === r.id} onClick={() => setSel(sel === r.id ? null : r.id)}>
            <span className="st-who">
              <span className="st-dial">
                <svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="33" /><path data-t="" /><path data-w="" /></svg>
                <b>{x.target ? pc(share(x)) : "0%"}</b>
              </span>
              <span><span className="st-nm"><bdi>{r.name}</bdi></span><small>الباقي</small><b className="st-left">{leftText(x)}</b></span>
            </span>
            <span className="st-rows">
              <span><span>المبيعات</span><b>{fmtMoney(x.sales)}</b></span>
              <span><span>الهدف</span><b>{fmtMoney(x.target)}</b></span>
              <span><span>زيارات {dayLabel}</span><b>{todayOf(r.id)}</b></span>
            </span>
          </button>;
        })}
        {!data.reps.length && <p className="st-empty">لا يوجد مناديب نشطون.</p>}
      </section>

      <section className="st-mid" aria-label="الهدف">
        <div className={`st-toast${toast ? " on" : ""}`} role="status">{toast}</div>
        <button type="button" className="st-heart" aria-label="مبيعات الفريق" onClick={() => { setSel(null); orb.current?.ripple(); }}>
          <span><small>{rep ? `مبيعات ${rep.name}` : product ? `مبيعات ${product.name}` : "مبيعات الفريق"}</small><b>{fmtMoney(focus.sales)}</b><i>ريال{focus.target ? `، ${pc(share(focus))} من الهدف` : ""}</i></span>
        </button>
        <div className="st-read">
          <svg className="st-pulse" viewBox="0 0 500 58" preserveAspectRatio="none" aria-hidden="true"><path d={line} /><path d={line} data-pulse="" /><path data-dot="" /></svg>
          <p className="st-cap">نبض آخر 30 يومًا: كل نبضة مبيعات يوم</p>
          <dl>
            <div><dt>الهدف</dt><dd>{fmtMoney(focus.target)}</dd></div>
            <div><dt>الباقي</dt><dd className={rep || product ? onPace(focus) ? "ok" : "no" : ""}>{leftText(focus)}</dd></div>
            <div><dt>{product ? "المندوب" : `زيارات ${dayLabel}`}</dt><dd>{product ? product.rep || "بلا مندوب" : todayOf(rep?.id)}</dd></div>
          </dl>
          <p className="st-say">{rep || product ? `${(rep ?? product)!.name} ${onPace(focus) ? "على المسار." : `أقل من المتوقع بـ ${fmtMoney(focus.due - focus.sales)} ريال.`} ` : ""}{rest(focus)}{!rep && !product && behind.length ? ` يحتاج متابعة: ${behind.join("، ")}.` : ""}</p>
        </div>
      </section>

      <section className="st-fld" aria-label="زيارات المناديب والخطة">
        <h2>زيارات المناديب والخطة</h2>
        <div className="st-days" role="group" aria-label="اليوم">
          {data.days.map(d => <button key={d.d} type="button" aria-pressed={d.d === shownDay?.d} onClick={() => setDay(d.d)}>
            <span>{d.d === data.today ? "اليوم" : dayName(d.d, { weekday: "long" })}</span><b>{Number(d.d.slice(8))}</b>{d.visits.some(v => v.ask) && <i title="فيه طلبات أطباء" />}
          </button>)}
        </div>
        {shownDay && (() => {
          const all = Object.values(shownDay.reps), sum = (k: "planned" | "done" | "outside") => all.reduce((a, x) => a + x[k], 0);
          return <>
            <p>{dayName(shownDay.d)}: {sum("planned") ? `نُفذت ${sum("done")} من ${sum("planned")} زيارة مخططة${past ? "" : " حتى الآن"}` : "لا زيارات في خطة هذا اليوم"}{sum("outside") ? `، و${sum("outside")} خارج الخطة` : ""}.</p>
            {data.reps.map(r => {
              const c = shownDay.reps[r.id], ok = !c.planned || (past ? c.done / c.planned >= .9 : c.done > 0);
              return <button key={r.id} type="button" className="st-row" aria-haspopup="dialog" onClick={() => setOpen({ kind: "rep", rep: r.id, day: shownDay.d })}>
                <span className="st-rn"><bdi>{r.name}</bdi></span>
                <span className="st-dots" aria-hidden="true">
                  {Array.from({ length: c.planned }, (_, k) => <i key={k} className={k < c.done ? "d" : past ? "x" : ""} />)}
                  {Array.from({ length: c.outside }, (_, k) => <i key={`o${k}`} className="o" />)}
                </span>
                <b className={!c.planned ? "na" : ok ? "ok" : "no"}>{c.planned ? `${c.done} من ${c.planned}` : "بلا خطة"}</b>
                <Icon name="chevron-left" size={18} className="st-go" />
                <small>{c.last ? `آخر زيارة ${c.last}` : past ? "لم يسجّل أي زيارة" : "لم يسجّل زيارة بعد"}{c.outside ? `، ${c.outside} خارج الخطة` : ""}{past && c.planned > c.done ? `، ${c.planned - c.done} فائتة` : ""}</small>
              </button>;
            })}
            <div className="st-key"><span><i className="d" />نُفذت من الخطة</span><span><i className={past ? "x" : ""} />{past ? "فائتة" : "لم تُنفذ بعد"}</span><span><i className="o" />خارج الخطة</span></div>
            <p>اضغط على اسم المندوب لعرض زياراته{canReport ? " وتحميل تقريرها" : ""}.</p>
            <h3>طلبات الأطباء في زيارات هذا اليوم <b>{asks.length}</b></h3>
            {asks.length ? asks.map(v => <button key={v.key} type="button" className="st-ask" aria-haspopup="dialog" onClick={() => setOpen({ kind: "ask", key: v.key, day: shownDay.d })}>
              <b><bdi>{v.doctor}</bdi>: {v.ask}</b><em><Icon name="chevron-left" size={18} /></em><small>{[repName(v.rep), v.at, v.clinic].filter(Boolean).join("، ")}</small>
            </button>) : <p>لا طلبات في زيارات هذا اليوم.</p>}
          </>;
        })()}
      </section>
    </div>

    <section className="st-bud" aria-label="الأصناف وأهدافها">
      <p><b>الأصناف وأهدافها</b>{data.products.length > 0 && <span>{late ? `${late} من ${data.products.length} أقل من المتوقع حتى اليوم` : per === "m" && !data.workday.no ? "لم يبدأ يوم عمل في الشهر بعد" : "كل الأصناف على المسار"}</span>}<span>الشريط يمتلئ كلما اقترب الصنف من هدفه</span></p>
      <div className="st-sy">
        {data.products.map((p, i) => {
          const x = p[per], n = Math.round(Math.min(1, share(x)) * 22), ok = onPace(x);
          return <button key={p.id} type="button" className={`st-item${ok ? "" : " late"}`} aria-pressed={sel === p.id} onClick={() => setSel(sel === p.id ? null : p.id)}>
            <small><bdi>{p.name}</bdi>{p.rep ? `، ${p.rep}` : ""}</small>
            <span className="st-bar" aria-hidden="true">{Array.from({ length: 22 }, (_, k) => <i key={k} className={k < n ? k === n - 1 ? "on hd" : "on" : ""} style={k < n ? { animationDelay: `${(k * .09 + i * .3).toFixed(2)}s` } : undefined} />)}</span>
            <span className="st-fig"><b className={ok ? "" : "no"}>{x.target && x.sales < x.target ? `باقي ${fmtMoney(x.target - x.sales)}` : leftText(x)}</b><span>{x.target ? `من ${fmtMoney(x.target)}` : `مبيعات ${fmtMoney(x.sales)}`}</span></span>
          </button>;
        })}
        {!data.products.length && <p className="st-empty">لا أهداف مسجّلة للأصناف.</p>}
      </div>
    </section>

    <dialog ref={dlg} className={`st-dlg${open?.kind === "rep" ? " wide" : ""}`} aria-label={open?.kind === "rep" ? `زيارات ${repName(open.rep)}` : "طلب الطبيب"} onClose={() => setOpen(null)}>
      {open?.kind === "rep" && openRep && <>
        <h2>زيارات {repName(open.rep)}</h2>
        <p>{dayName(open.day)}: {daySummary(openRep.reps[open.rep], open.day < data.today)}.</p>
        <div className="st-act">
          {canReport && <button type="button" className="go" onClick={download}><Icon name="download" size={18} />حمّل التقرير (PDF)</button>}
          <button type="button" onClick={() => setOpen(null)}>إغلاق</button>
        </div>
        <p className="st-msg" role="status">{note}</p>
        {openList.length ? <ul>{openList.map(card)}</ul> : <p>لا زيارات ولا خطة لهذا اليوم.</p>}
      </>}
      {open?.kind === "ask" && openAsk && <>
        <h2>طلب في زيارة {repName(openAsk.rep)}</h2>
        <p>{dayName(open.day)}، {openAsk.followed ? "تمت متابعة الزيارة" : "لم تُسجّل متابعة بعد"}</p>
        <ul>{card(openAsk)}</ul>
        <div className="st-act"><button type="button" onClick={() => setOpen(null)}>إغلاق</button></div>
      </>}
    </dialog>
  </div>;
}
