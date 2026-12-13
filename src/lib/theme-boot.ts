/**
 * Inline script that applies the saved light/dark choice before first paint (rendered in app/layout.tsx).
 *
 * Keep this in a plain module, never in a "use client" file: a server component that imports a value from a
 * client module gets a client reference instead of the string. The <head> then waits on that JS chunk while it
 * hydrates, and when it does, React 19 loses its place in <head> and every page fails hydration with
 * "Minified React error #418 (HTML)". Timing made it show mostly on the second page of a session.
 */
// Dark mode is switched off (the owner's call): the app is light only, and a dark choice saved on a device is cleared.
export const THEME_BOOT = `try{localStorage.removeItem('es-theme');}catch(e){}`;
