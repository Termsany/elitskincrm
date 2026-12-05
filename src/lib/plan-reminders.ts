import { addDays, riyadhNow } from "@/lib/fmt";

/** Riyadh date (YYYY-MM-DD) and hour now. */
export function riyadhDateParts(now = new Date()) {
  const { date, hour } = riyadhNow(now);
  return { date, hour };
}

export function taskReminderDateWindow(now = new Date()) {
  const { date: today } = riyadhDateParts(now);
  return { today, tomorrow: addDays(today, 1) };
}
