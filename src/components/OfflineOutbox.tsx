"use client";
import { useEffect, useRef } from "react";
import { flushOutbox } from "@/lib/outbox";
import { useToast } from "@/components/Toast";

/** Sends the expenses and requests saved on this device with no connection: at start, when the connection is back, and every minute. */
export default function OfflineOutbox() {
  const toast = useToast(), say = useRef(toast);
  useEffect(() => { say.current = toast; }, [toast]);
  useEffect(() => {
    if (typeof window === "undefined" || window.self !== window.top || typeof indexedDB === "undefined") return;
    const run = () => { void flushOutbox().then(n => { if (n) say.current(n === 1 ? "أُرسل عنصر محفوظ على الجهاز" : `أُرسلت ${n} عناصر محفوظة على الجهاز`, "success"); }); };
    run();
    window.addEventListener("online", run);
    const t = setInterval(run, 60_000);
    return () => { window.removeEventListener("online", run); clearInterval(t); };
  }, []);
  return null;
}
