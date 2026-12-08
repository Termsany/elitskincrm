"use client";
import { useEffect } from "react";
import { reportDevice } from "@/lib/push-client";

/** Signed-in pages: tells the server how this device is set up (at most once a day, or when it changed). */
export default function DeviceReport() {
  useEffect(() => { void reportDevice(); }, []);
  return null;
}
