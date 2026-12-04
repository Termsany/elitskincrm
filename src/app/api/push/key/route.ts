import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { getVapidKeys } from "@/lib/push";

/** Public VAPID key the browser subscribes with. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { return NextResponse.json({ publicKey: (await getVapidKeys()).publicKey }); }
  catch (e) { console.error("push key", e); return NextResponse.json({ error: "تعذّر تجهيز إشعارات الجوال" }, { status: 500 }); }
}
