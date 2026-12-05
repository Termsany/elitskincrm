/** The Riyadh calendar day of a moment as YYYY-MM-DD (the business day everywhere in the CRM). */
export const riyadhDay = (t: string | number | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(t));
/** Today in Riyadh as YYYY-MM-DD. */
export const riyadhToday = () => riyadhDay(new Date());
