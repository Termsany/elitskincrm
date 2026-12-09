"use client";
import {useEffect, useState} from "react";
import {usePathname} from "next/navigation";
import {captureInstall} from "@/lib/push-client";
import {TONE} from "@/components/ui";

export default function OfflineServiceWorker(){
  // the install prompt comes once, early in the page load: keep it for the rep home's «ثبّت»
  useEffect(()=>captureInstall(),[]);
  useEffect(()=>{
    if(!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js",{scope:"/"}).catch(()=>undefined);
  },[]);
  const [online,setOnline]=useState(true);
  useEffect(()=>{
    const f=()=>setOnline(navigator.onLine); f();
    window.addEventListener("online",f); window.addEventListener("offline",f);
    return()=>{window.removeEventListener("online",f); window.removeEventListener("offline",f);};
  },[]);
  // the visit form has its own notice about saving on the device
  const path=usePathname();
  if(online || path==="/visits/new" || path.startsWith("/login")) return null;
  return <div role="status" className={`sticky top-0 z-[60] px-4 py-2 text-center text-xs font-medium ${TONE.warn}`}>لا يوجد اتصال — تعرض آخر نسخة محفوظة على الجهاز، وتُرسل الزيارات والحضور عند عودة الاتصال</div>;
}
