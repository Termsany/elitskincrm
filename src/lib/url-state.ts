/**
 * Keeps a page's chosen tab in the address without a navigation, so a copied link, a reload and «رجوع» open the same tab.
 * Only names of tabs and views go here; never notes or a person's data.
 */
export function setUrlParam(key: string, value: string | null, drop: string[] = []) {
  if (typeof window === "undefined") return;
  const u = new URL(window.location.href);
  if (value) u.searchParams.set(key, value); else u.searchParams.delete(key);
  for (const k of drop) u.searchParams.delete(k);
  window.history.replaceState(window.history.state, "", `${u.pathname}${u.search}${u.hash}`);
}
