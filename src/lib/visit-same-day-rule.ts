/** Text and day helper of the one-visit-per-doctor-per-day rule (no db import, so the visit form uses it too; the server decides). */
export const SAME_DAY_ERROR = "سجّلت زيارة لهذا الطبيب في اليوم نفسه. لا يمكن تسجيل زيارتين لطبيب واحد في يوم واحد؛ عدّل الزيارة المسجلة من صفحة «الزيارات».";
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(d);
export const sameRiyadhDay = (a: string | Date, b: string | Date) => { const x = new Date(a), y = new Date(b); return !isNaN(+x) && !isNaN(+y) && dayOf(x) === dayOf(y); };
