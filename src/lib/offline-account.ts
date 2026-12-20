/**
 * Client: which account this page belongs to, for work kept on the device (lib/offline-sync). A shared tablet is used by several
 * reps, so a queued visit or check-in carries the account that saved it and is sent only while that account is signed in.
 * - the page's account comes from the server-rendered shell (`data-es-account`, see AppShell), so it is right even for a page
 *   opened from the copy saved on the device;
 * - ACCOUNT_KEY is the account of the latest page opened in this browser: another tab signing in as someone else changes it;
 * - SIGNOUT_PENDING_KEY is set when the rep signed out but the server could not be told (lib/sign-out).
 */
export type Account = { id: string; name: string };
export const ACCOUNT_KEY = "elite_account";
export const SIGNOUT_PENDING_KEY = "elite_signout_pending";

export function currentAccount(): Account | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>("[data-es-account]");
  const id = el?.dataset.esAccount;
  return id ? { id, name: el.dataset.esAccountName || "" } : null;
}
export function markAccount(id: string) { try { localStorage.setItem(ACCOUNT_KEY, id); } catch { /* storage blocked: the server still checks the account */ } }
export function unmarkAccount() { try { localStorage.removeItem(ACCOUNT_KEY); } catch { /* storage blocked */ } }
/** True when this browser no longer belongs to `id`: a sign-out is pending, or a newer page was opened by another account. */
export function sessionMoved(id: string): boolean {
  try {
    if (localStorage.getItem(SIGNOUT_PENDING_KEY)) return true;
    const mark = localStorage.getItem(ACCOUNT_KEY);
    return !!mark && mark !== id;
  } catch { return false; }
}
