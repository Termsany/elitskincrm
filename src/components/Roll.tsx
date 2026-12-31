"use client";
import { useEffect, useRef, useState } from "react";

const NUMBER = /\d[\d,]*(?:\.\d+)?/;
const still = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A figure that counts to its value: the first number of the text moves and its words stay. It counts from zero when it
 * first shows and from the last figure when a refresh changes it, so a new sale is seen arriving. Still for readers who asked for less motion.
 */
export function Roll({ text, delay = 0 }: { text: string; delay?: number }) {
  const m = text.match(NUMBER), to = m ? Number(m[0].replace(/,/g, "")) : null, dec = m?.[0].split(".")[1]?.length ?? 0;
  const [now, setNow] = useState<number | null>(() => to === null || still() ? null : 0); const last = useRef(0);
  useEffect(() => {
    if (to === null || last.current === to || still()) { if (to !== null) last.current = to; setNow(null); return; }
    const from = last.current; let id = 0, start = 0;
    const step = (t: number) => {
      start ||= t + delay; const k = Math.max(0, Math.min(1, (t - start) / 900)), e = 1 - (1 - k) ** 3;
      last.current = from + (to - from) * e; setNow(k < 1 ? last.current : null);
      if (k < 1) id = requestAnimationFrame(step); else last.current = to;
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [to, delay]);
  if (now === null || !m) return <>{text}</>;
  const shown = now.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return <>{text.slice(0, m.index)}{m[0].includes(",") || now < 1000 ? shown : shown.replace(/,/g, "")}{text.slice(m.index! + m[0].length)}</>;
}
