"use client";
import { useEffect } from "react";
import { warmOfflinePages } from "@/lib/offline-pages";

export default function OfflineWarm({ paths }: { paths: string[] }) {
  const key = paths.join(",");
  useEffect(() => { warmOfflinePages(key.split(",")); }, [key]);
  return null;
}
