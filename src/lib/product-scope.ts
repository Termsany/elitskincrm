/**
 * Which products a user works with. A sales rep works only with the products he owns (products.rep_id) or shares
 * (products.shared_rep_id, the shared product GRO); the owner and the sales manager work with all of them.
 * The ids come with the session (lib/session), so every screen and every write checks the same list.
 */
export type ScopeUser = { role: string; product_ids: string[] };

export const SCOPE_ERROR = "هذا المنتج غير مسند إليك";

/** The rep's product ids, or null when the user is not limited. Pass it to SQL as a uuid[] parameter with scopeSql. */
export function scopeIds(u: ScopeUser): string[] | null { return u.role === "sales_rep" ? u.product_ids : null; }

/** `(no limit OR <column> is one of the rep's products)` for the uuid[] parameter at position n. */
export function scopeSql(column: string, n: number): string { return `($${n}::uuid[] IS NULL OR ${column} = ANY($${n}::uuid[]))`; }

/** True when a rep may use every one of these products; `also` are ids he may keep (already on the record he edits). */
export function inScope(u: ScopeUser, ids: Array<string | null | undefined>, also: string[] = []): boolean {
  const mine = scopeIds(u);
  if (!mine) return true;
  const ok = new Set([...mine, ...also]);
  return ids.every(id => !id || ok.has(id));
}
