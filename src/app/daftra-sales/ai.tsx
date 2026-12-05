"use client";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { Card } from "./kit";
import { FIELD, LABEL, SOFT_SM, TONE } from "@/components/office/kit";

type Msg = { role: "user" | "assistant"; content: string };

/** Chat with the AI advisor: it reads the period's Daftra numbers on the server and answers in plain Arabic. */
export function AiAdvisor({ d, range, reload, chips, ask, endpoint, placeholder = "اكتب سؤالك عن المبيعات، الأهداف، المناديب، العيادات…", canSetup = true, extra }: { d: { ai?: boolean }; range?: [string, string]; reload: () => void; chips: string[]; ask: { q: string; n: number } | null; endpoint: string; placeholder?: string; canSetup?: boolean; extra?: Record<string, string> }) {
  const [setup, setSetup] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]); const [q, setQ] = useState(""); const [busy, setBusy] = useState(false);
  const ctl = useRef<AbortController | null>(null); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs]);
  useEffect(() => () => ctl.current?.abort(), []);
  const sendRef = useRef<(t: string) => void>(() => {});
  // a smart button elsewhere on the page asked a question: send it once
  useEffect(() => { if (ask?.q && d.ai) sendRef.current(ask.q); }, [ask?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(text: string) {
    const t = text.trim(); if (!t || busy) return;
    const history: Msg[] = [...msgs, { role: "user", content: t }];
    setMsgs([...history, { role: "assistant", content: "" }]); setQ(""); setBusy(true);
    const put = (c: string) => setMsgs(m => [...m.slice(0, -1), { role: "assistant", content: c }]);
    ctl.current = new AbortController();
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, signal: ctl.current.signal, body: JSON.stringify({ ...(range ? { from: range[0], to: range[1] } : {}), ...(extra || {}), messages: history }) });
      if (!r.ok || !r.body) { const j = await r.json().catch(() => null); put(j?.error || "تعذر الوصول إلى المستشار"); return; }
      const reader = r.body.getReader(); const dec = new TextDecoder(); let acc = "";
      for (;;) { const { done, value } = await reader.read(); if (done) break; acc += dec.decode(value, { stream: true }); put(acc); }
      if (!acc.trim()) put("لم يصل رد، حاول مرة أخرى");
    } catch (e) { if ((e as Error).name !== "AbortError") put("انقطع الاتصال، حاول مرة أخرى"); }
    finally { setBusy(false); }
  }

  sendRef.current = t => void send(t);
  if (!d.ai && !canSetup) return null;
  if (!d.ai || setup) return <AiSetup onClose={d.ai ? () => setSetup(false) : undefined} onSaved={() => { setSetup(false); reload(); }} />;
  return <Card title="اسأل المستشار الذكي" right={<span className="flex items-center gap-2">{msgs.length > 0 && <button type="button" onClick={() => { ctl.current?.abort(); setMsgs([]); }} className={SOFT_SM}>محادثة جديدة</button>}
    {canSetup && <button type="button" onClick={() => setSetup(true)} aria-label="إعدادات الذكاء الاصطناعي" title="إعدادات الذكاء الاصطناعي" className="es-iconbtn es-iconbtn-sm"><Icon name="settings" size={16} /></button>}</span>}>
    {!busy && <div className="mb-3 flex flex-wrap gap-2">{chips.map(a => <button key={a} type="button" onClick={() => void send(a)} className="rounded-2xl bg-[var(--surface-2)] px-3.5 py-2 text-right text-[13px] font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)]">{a}</button>)}</div>}
    {msgs.length > 0 && <div className="space-y-3">{msgs.map((m, i) => <div key={i} className={m.role === "user" ? "flex justify-start" : "flex justify-end"}>
      <div dir="auto" className={`max-w-[92%] whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-[14px] leading-7 ${m.role === "user" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)]"}`}>{m.content || <span className="animate-pulse text-[var(--muted)]">جارٍ تحليل أرقامك…</span>}</div>
    </div>)}<div ref={end} /></div>}
    <form onSubmit={e => { e.preventDefault(); void send(q); }} className="mt-3 flex gap-2">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} aria-label="سؤالك" className={`${FIELD} !h-12 flex-1`} />
      {busy ? <button type="button" onClick={() => ctl.current?.abort()} className="es-btn-soft !h-12 shrink-0">إيقاف</button>
        : <button type="submit" disabled={!q.trim()} className="es-btn-accent !h-12 shrink-0 disabled:opacity-40"><Icon name="send" size={16} />اسأل</button>}
    </form>
  </Card>;
}

type Prov = { id: string; name: string; base_url: string; keys: string };
type Status = { configured: boolean; source?: "app" | "server"; provider?: string; base_url?: string; model?: string; key_hint?: string };

/** Connect the advisor to an AI provider: pick the provider, paste the key, test it, pick a model, save. */
function AiSetup({ onSaved, onClose }: { onSaved: () => void; onClose?: () => void }) {
  const toast = useToast();
  const [provs, setProvs] = useState<Prov[]>([]); const [st, setSt] = useState<Status | null>(null);
  const [provider, setProvider] = useState("anthropic"); const [base, setBase] = useState(""); const [key, setKey] = useState("");
  const [models, setModels] = useState<string[] | null>(null); const [model, setModel] = useState(""); const [busy, setBusy] = useState("");
  useEffect(() => { fetch("/api/admin/finance/ai/settings", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => {
    if (!j) return; setProvs(j.providers || []); setSt(j.status);
    if (j.status?.source === "app") { setProvider(j.status.provider); setBase(j.status.provider === "custom" ? j.status.base_url : ""); setModel(j.status.model); }
  }).catch(() => {}); }, []);
  const cur = provs.find(p => p.id === provider);
  const saved = st?.source === "app" && st.provider === provider;
  const body = () => JSON.stringify({ provider, base_url: base, api_key: key, model });
  const call = async (method: string) => { const r = await fetch("/api/admin/finance/ai/settings", { method, headers: { "content-type": "application/json" }, body: method === "DELETE" ? undefined : body() }); return { ok: r.ok, j: await r.json().catch(() => null) }; };

  async function test() {
    setBusy("test"); const { ok, j } = await call("POST"); setBusy("");
    if (!ok) { setModels(null); toast(j?.error || "تعذر اختبار المفتاح", "error"); return; }
    setModels(j.models || []); if (!(j.models || []).includes(model)) setModel(provider === "anthropic" && (j.models || []).includes("claude-opus-5-5") ? "claude-opus-5-5" : "");
    toast(`المفتاح يعمل، و${(j.models || []).length} نموذج متاح`, "success");
  }
  async function save() {
    setBusy("save"); const { ok, j } = await call("PUT"); setBusy("");
    if (!ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast("تم ربط المستشار", "success"); onSaved();
  }
  async function disconnect() {
    setBusy("del"); const { ok, j } = await call("DELETE"); setBusy("");
    if (!ok) { toast(j?.error || "تعذر الفصل", "error"); return; }
    toast("تم الفصل وحذف المفتاح", "info"); onSaved();
  }
  const fld = FIELD;
  return <Card title="ربط المستشار بالذكاء الاصطناعي" right={onClose && <button type="button" onClick={onClose} className={SOFT_SM}>رجوع</button>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block"><span className={LABEL}>المزوّد</span>
        <select value={provider} onChange={e => { setProvider(e.target.value); setModels(null); setModel(""); setKey(""); }} className={fld}>{provs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="block"><span className={LABEL}>مفتاح الـ API{cur?.keys ? ` (من ${cur.keys})` : ""}</span>
        <input type="password" autoComplete="off" value={key} onChange={e => { setKey(e.target.value); setModels(null); }} placeholder={saved ? `محفوظ ${st?.key_hint || ""}، اتركه فارغًا للإبقاء عليه` : "sk-…"} dir="ltr" className={fld} /></label>
      {provider === "custom" && <label className="block sm:col-span-2"><span className={LABEL}>عنوان الـ API</span>
        <input value={base} onChange={e => { setBase(e.target.value); setModels(null); }} placeholder="https://api.example.com/v1" dir="ltr" className={fld} /></label>}
      <label className="block sm:col-span-2"><span className={LABEL}>النموذج</span>
        {models && models.length > 0 ? <select value={model} onChange={e => setModel(e.target.value)} className={fld} dir="ltr"><option value="">اختر</option>{models.map(m => <option key={m} value={m}>{m}</option>)}</select>
          : <input value={model} onChange={e => setModel(e.target.value)} placeholder="اختبر المفتاح لعرض النماذج" dir="ltr" className={fld} />}</label>
    </div>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" disabled={!!busy || (!key.trim() && !saved)} onClick={() => void test()} className="es-btn-soft disabled:opacity-40">{busy === "test" ? "جارٍ الاختبار…" : "اختبار المفتاح"}</button>
      <button type="button" disabled={!!busy || !model.trim() || (!key.trim() && !saved)} onClick={() => void save()} className="es-btn-accent disabled:opacity-40">{busy === "save" ? "جارٍ الحفظ…" : "حفظ"}</button>
      {st?.source === "app" && <button type="button" disabled={!!busy} onClick={() => void disconnect()} className={`es-btn-soft ms-auto ${TONE.bad} disabled:opacity-40`}>فصل وحذف المفتاح</button>}
    </div>
  </Card>;
}
