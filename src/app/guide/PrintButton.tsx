"use client";
import { Icon } from "@/components/Icon";

export default function PrintButton() {
  return <button type="button" onClick={() => window.print()} className="es-btn-soft shrink-0 print:hidden"><Icon name="print" size={17} />طباعة</button>;
}
