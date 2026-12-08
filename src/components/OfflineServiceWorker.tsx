"use client";
import {useEffect} from "react";
import {captureInstall} from "@/lib/push-client";

export default function OfflineServiceWorker(){
  // the install prompt comes once, early in the page load: keep it for the rep home's «ثبّت»
  useEffect(()=>captureInstall(),[]);
  useEffect(()=>{
    if(!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js",{scope:"/"}).catch(()=>undefined);
  },[]);
  return null;
}
