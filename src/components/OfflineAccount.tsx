"use client";
import { useEffect } from "react";
import { markAccount } from "@/lib/offline-account";
import { bindOfflineAccount } from "@/lib/offline-pages";

/**
 * First thing in the shell, so it runs before the screens start sending: records which account this browser now shows (an older
 * tab of another account stops sending) and tells the service worker whose pages it may keep on the device.
 */
export default function OfflineAccount({ account }: { account: string }) {
  useEffect(() => {
    if (window.self !== window.top) return; // a page opened by the offline warm-up
    markAccount(account);
    void bindOfflineAccount(account);
    // a service worker that takes over later (first install, an update) has to be told too
    const sw = navigator.serviceWorker;
    const rebind = () => { void bindOfflineAccount(account); };
    sw?.addEventListener("controllerchange", rebind);
    // ask the browser not to evict what waits on this device (it may decline)
    void navigator.storage?.persist?.().catch(() => false);
    return () => sw?.removeEventListener("controllerchange", rebind);
  }, [account]);
  return null;
}
