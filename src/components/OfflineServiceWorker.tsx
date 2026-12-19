"use client";
import {useEffect, useState} from "react";
import {usePathname} from "next/navigation";
import {captureInstall} from "@/lib/push-client";
import {TONE} from "@/components/ui";
import {ask} from "@/lib/offline-pages";

/** «اليوم 10:32» / «أمس 18:05» / «12/14 09:10», in Riyadh time. */
function savedLabel(iso:string){
  const d=new Date(iso); if(isNaN(+d)) return "";
  const tz="Asia/Riyadh", day=(x:Date)=>x.toLocaleDateString("en-CA",{timeZone:tz});
  const time=d.toLocaleTimeString("ar-SA-u-nu-latn",{timeZone:tz,hour:"2-digit",minute:"2-digit",hour12:false});
  const now=new Date(), y=new Date(+now-864e5);
  if(day(d)===day(now)) return `اليوم ${time}`;
  if(day(d)===day(y)) return `أمس ${time}`;
  return `${d.toLocaleDateString("ar-SA-u-nu-latn",{timeZone:tz,day:"numeric",month:"numeric"})} ${time}`;
}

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
  // when this page came from the copy saved on the device (no connection, or a network too slow to wait for)
  const path=usePathname();
  const [savedAt,setSavedAt]=useState<string|null>(null);
  useEffect(()=>{
    if(typeof window==="undefined"||window.self!==window.top) return;
    let live=true;
    void ask<{savedAt:string|null}>({type:"offline-served"}).then(r=>{ if(live) setSavedAt(r?.savedAt||null); });
    return()=>{live=false;};
  },[path,online]);
  if(typeof window!=="undefined"&&window.self!==window.top) return null;
  if(path.startsWith("/login")) return null;
  // the visit form has its own notice about saving on the device
  if(online && !savedAt) return null;
  if(!online && path==="/visits/new") return null;
  const when=savedAt?savedLabel(savedAt):"";
  return <div role="status" className={`sticky top-0 z-[60] px-4 py-2 text-center text-xs font-medium ${TONE.warn}`}>
    {online?"الاتصال ضعيف — تعرض نسخة محفوظة على الجهاز":"لا يوجد اتصال — تعرض آخر نسخة محفوظة على الجهاز"}{when?` (آخر تحديث ${when})`:""}{online?"":"، وتُرسل الزيارات والحضور والمصروفات عند عودة الاتصال"}
  </div>;
}
