export type DbGuard = { ok: boolean; reason: string; database: string };
export function isolatedDb(url?: string | undefined): DbGuard;
export function stripRealDb(env: Record<string, string | undefined>): string | null;
export function requireIsolatedDb(what: string): DbGuard;
