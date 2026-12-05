"use client";
import { useEffect } from "react";
export default function AutoPrint() {
  useEffect(() => { const t = setTimeout(() => window.print(), 600); return () => clearTimeout(t); }, []);
  return <button type="button" onClick={() => window.print()} className="es-btn-accent no-print fixed left-3 top-3 z-10">طباعة / حفظ PDF</button>;
}
