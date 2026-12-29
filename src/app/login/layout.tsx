import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";

/** Someone already signed in goes home. The session is checked, not the cookie, so an ended session gets the form instead of a redirect loop. */
export default async function LoginLayout({ children }: { children: React.ReactNode }) {
  if (await getCurrentUser().catch(() => null)) redirect("/");
  return children;
}
