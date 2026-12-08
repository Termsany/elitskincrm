import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { deviceReportSchema, saveDevice } from "@/lib/devices";

/** This device's setup (installed app or browser, platform, notifications), sent at most once a day by lib/push-client.reportDevice. */
export async function POST(req: Request) {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const parsed = deviceReportSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "بيانات الجهاز غير صالحة" }, { status: 400 });
  await saveDevice(user.id, parsed.data, req.headers.get("user-agent") ?? "");
  return NextResponse.json({ ok: true });
}
