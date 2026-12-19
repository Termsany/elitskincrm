/** Save or share a file without leaving the app. The installed iPad app has no back button, so a plain link to a
 *  file strands the user on it. Touch devices get the share sheet (Save to Files, AirDrop, open in…); desktop gets
 *  a normal download. `ready` is a copy fetched in advance, which keeps the share call inside the tap. */
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };
export async function saveUrl(url: string, name: string, ready?: File | null, dlUrl = url) {
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const dl = (href: string) => { const a = document.createElement("a"); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
  if (!touch) { dl(dlUrl); return; }
  let file = ready || null;
  if (!file) { const r = await fetch(url); if (!r.ok) throw new Error("تعذر تحميل الملف"); const b = await r.blob(); file = new File([b], /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.${EXT[b.type] || "bin"}`, { type: b.type }); }
  try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; } }
  catch (e) { if ((e as Error).name === "AbortError") return; }
  const u = URL.createObjectURL(file); dl(u); setTimeout(() => URL.revokeObjectURL(u), 30000);
}
