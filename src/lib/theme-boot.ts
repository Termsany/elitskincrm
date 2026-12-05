/**
 * Inline script that applies the saved light/dark choice before first paint (rendered in app/layout.tsx).
 *
 * Keep this in a plain module, never in a "use client" file: a server component that imports a value from a
 * client module gets a client reference instead of the string. The <head> then waits on that JS chunk while it
 * hydrates, and when it does, React 19 loses its place in <head> and every page fails hydration with
 * "Minified React error #418 (HTML)". Timing made it show mostly on the second page of a session.
 */
export const THEME_BOOT = `try{var t=localStorage.getItem('es-theme');if(t==='dark')document.documentElement.dataset.theme='dark';}catch(e){}`;
