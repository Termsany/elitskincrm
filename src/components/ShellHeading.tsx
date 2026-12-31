"use client";
import { useEffect, useState } from "react";

/**
 * Every page has one main heading for a screen reader. Many pages show their name only in the top bar, which sits outside
 * <main>; this gives those a hidden <h1>, and steps aside on a page that brings its own.
 */
export default function ShellHeading({ title }: { title: string }) {
  const [own, setOwn] = useState(false);
  useEffect(() => {
    const look = () => setOwn(!!document.querySelector("main h1:not([data-shell-h1])"));
    look(); const t = setTimeout(look, 1500); // pages that draw their heading after loading
    return () => clearTimeout(t);
  }, [title]);
  return title && !own ? <h1 data-shell-h1 className="sr-only">{title}</h1> : null;
}
