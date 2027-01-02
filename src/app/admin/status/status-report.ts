import { dayName, daySummary, type DayCount, type StatusVisit } from "@/lib/status-core";

/** One rep's day as a PDF: drawn on A4 canvases (the browser shapes the Arabic) and wrapped as a PDF. */
export async function dayReport(rep: string, day: string, today: string, count: DayCount, visits: StatusVisit[]) {
  const F = getComputedStyle(document.body).fontFamily;
  // a device without the fallback face rejects the whole list: the report is still drawn with what has loaded
  await Promise.all([400, 600, 700].map(w => document.fonts.load(`${w} 26px ${F}`, "تقرير 1").catch(() => [])));
  const W = 1240, H = 1754, M = 90, pages: HTMLCanvasElement[] = [];
  let x!: CanvasRenderingContext2D, y = 0;
  const page = () => {
    const c = document.createElement("canvas"); c.width = W; c.height = H; x = c.getContext("2d")!;
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); x.direction = "rtl"; x.textAlign = "right"; pages.push(c); y = M - 20;
  };
  // a long note wraps, and goes on to the next page when it has to
  const text = (s: string, px: number, weight: number, color: string) => {
    const lines: string[] = [];
    x.font = `${weight} ${px}px ${F}`;
    for (const part of s.split("\n")) {
      let line = "";
      for (const word of part.split(" ")) { const t = line ? `${line} ${word}` : word; if (x.measureText(t).width > W - 2 * M && line) { lines.push(line); line = word; } else line = t; }
      lines.push(line);
    }
    for (const l of lines) { if (y + px + 10 > H - M) page(); y += px + 10; x.font = `${weight} ${px}px ${F}`; x.fillStyle = color; x.fillText(l, W - M, y); }
  };
  page();
  text(`تقرير زيارات ${rep}`, 46, 700, "#0b2540");
  text(dayName(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" }), 28, 600, "#1a7f6d");
  text(daySummary(count, day < today), 26, 400, "#51606e");
  y += 16;
  visits.forEach((v, i) => {
    if (y > H - M - (v.id ? 260 : 130)) page();
    y += 18; x.fillStyle = "#dfe6ec"; x.fillRect(M, y, W - 2 * M, 2); y += 10;
    text(`${i + 1}. ${v.doctor}  |  ${v.stateText}`, 30, 700, "#0b2540");
    const where = [v.clinic, v.city].filter(Boolean).join("، ");
    text([where, v.at ? `وقت الزيارة: ${v.at}` : "حسب خطة هذا اليوم"].filter(Boolean).join("  |  "), 24, 400, "#51606e");
    if (v.id) text(`ملاحظات المندوب: ${v.note || "لم يكتب ملاحظات"}`, 26, 400, "#1d2a36");
    const result = [v.outcome && `النتيجة: ${v.outcome}`, v.nextDay && `المتابعة القادمة: ${dayName(v.nextDay)}${v.nextNote ? ` (${v.nextNote})` : ""}`].filter(Boolean).join("  |  ");
    if (result) text(result, 24, 400, "#51606e");
    if (v.ask) text(`طلب الطبيب: ${v.ask}`, 26, 600, "#8a5a1e");
  });
  if (!visits.length) text("لا زيارات في هذا اليوم.", 28, 400, "#51606e");

  const enc = new TextEncoder(), parts: Uint8Array<ArrayBuffer>[] = [], at: number[] = [];
  let len = 0;
  const put = (v: string | Uint8Array<ArrayBuffer>) => { const u = typeof v === "string" ? enc.encode(v) : v; parts.push(u); len += u.length; };
  const obj = (n: number, head: string, bin?: Uint8Array<ArrayBuffer>) => { at[n] = len; put(`${n} 0 obj\n${head}\n`); if (bin) { put("stream\n"); put(bin); put("\nendstream\n"); } put("endobj\n"); };
  put("%PDF-1.4\n");
  obj(1, "<</Type/Catalog/Pages 2 0 R>>");
  obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}]>>`);
  pages.forEach((cv, i) => {
    const n = 3 + i * 3, jpg = Uint8Array.from(atob(cv.toDataURL("image/jpeg", .9).split(",")[1]), ch => ch.charCodeAt(0)), cmd = enc.encode("q 595 0 0 842 0 0 cm /I Do Q");
    obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n + 2} 0 R>>>>/Contents ${n + 1} 0 R>>`);
    obj(n + 1, `<</Length ${cmd.length}>>`, cmd);
    obj(n + 2, `<</Type/XObject/Subtype/Image/Width ${W}/Height ${H}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>`, jpg);
  });
  const xref = len, count_ = 3 + pages.length * 3;
  put(`xref\n0 ${count_}\n0000000000 65535 f \n${Array.from({ length: count_ - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${count_}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}
