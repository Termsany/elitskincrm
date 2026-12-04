import { useSyncExternalStore } from "react";

/** The design-preview accent on <html data-accent> ("" = brand teal, "lime", "aurora"); follows live changes. */
const subscribe = (cb: () => void) => {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });
  return () => mo.disconnect();
};
export function useAccent(): string {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.accent || "", () => "");
}
