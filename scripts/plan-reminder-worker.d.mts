export const MAX_DB_FAILURES: number;
export function riyadhParts(now?: Date): { date: string; hour: number };
export function isReminderHour(now?: Date): boolean;
export function dueDailyJobs(lastRun: { plans: string; tasks: string; cleanup: string }, now?: Date): { date: string; plans: boolean; tasks: boolean; cleanup: boolean };
export function sendTaskReminders(options?: { secret?: string; baseUrl?: string; fetchImpl?: typeof fetch }): Promise<number>;
export const CLEANUP_STATEMENTS: [string, string][];
export function runDailyCleanup(db?: { query: (sql: string) => Promise<{ rowCount: number | null }> }): Promise<Record<string, number>>;
