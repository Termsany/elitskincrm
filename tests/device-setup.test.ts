import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ user: null as { id: string; role: string; manager?: boolean } | null, queries: [] as Array<{ sql: string; args?: unknown[] }>, rows: [] as object[] }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => state.user }));
vi.mock("@/lib/db", () => {
  const query = async (sql: string, args?: unknown[]) => { state.queries.push({ sql, args }); return { rows: sql.startsWith("SELECT") ? state.rows : [], rowCount: 0 }; };
  return { query, pool: { query } };
});
import { platformOf, setupStatus, setupStep, STALE_DAYS, type DeviceRow } from "@/lib/device-status";
import { deviceNeed } from "@/lib/rep-home";
import { deviceStatuses } from "@/lib/devices";
import { POST } from "@/app/api/my/device/route";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const PIXEL = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const NOW = Date.parse("2026-12-08T09:00:00Z");
const at = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();
const dev = (x: Partial<DeviceRow>): DeviceRow => ({ platform: "ios", installed: true, push: "on", last_seen: at(0), ...x });

beforeEach(() => { state.user = null; state.queries = []; state.rows = []; });

describe("platform", () => {
  it("iPhone, an iPad asking for the desktop site, Android, else a computer", () => {
    expect(platformOf(IPHONE)).toBe("ios");
    expect(platformOf(MAC, true)).toBe("ios");
    expect(platformOf(PIXEL)).toBe("android");
    expect(platformOf(MAC)).toBe("desktop");
  });
});

describe("the step left on this device (rep home prompt)", () => {
  it("a phone in a browser tab installs first, whatever the notifications", () => {
    for (const push of ["on", "off", "denied", "unsupported"] as const) {
      expect(setupStep({ platform: "ios", installed: false, push })).toBe("install");
      expect(setupStep({ platform: "android", installed: false, push })).toBe("install");
    }
  });
  it("installed: blocked → how to allow, off → enable, on → nothing; an iPhone app without Web Push needs iOS 16.4", () => {
    expect(setupStep({ platform: "android", installed: true, push: "denied" })).toBe("denied");
    expect(setupStep({ platform: "ios", installed: true, push: "off" })).toBe("enable");
    expect(setupStep({ platform: "ios", installed: true, push: "on" })).toBeNull();
    expect(setupStep({ platform: "ios", installed: true, push: "unsupported" })).toBe("update-ios");
    expect(setupStep({ platform: "android", installed: true, push: "unsupported" })).toBeNull();
  });
  it("a computer is never asked to install, only to turn notifications on", () => {
    expect(setupStep({ platform: "desktop", installed: false, push: "on" })).toBeNull();
    expect(setupStep({ platform: "desktop", installed: false, push: "off" })).toBe("enable");
    expect(setupStep({ platform: "desktop", installed: false, push: "denied" })).toBe("denied");
  });
  it("becomes a «مطلوب منك» row with its button, none when set up", () => {
    expect(deviceNeed("install")).toMatchObject({ key: "device", label: "ثبّت الميدان على هاتفك", action: "device", cta: "ثبّت", tone: "warn" });
    expect(deviceNeed("enable")).toMatchObject({ label: "فعّل الإشعارات على هذا الجهاز", cta: "فعّل" });
    expect(deviceNeed(null)).toBeNull();
  });
});

describe("the owner's status per rep", () => {
  it("no device recorded yet", () => expect(setupStatus([], NOW)).toMatchObject({ key: "none", tone: "mute" }));
  it("installed with notifications on is ready, naming the device and when it was seen", () => {
    expect(setupStatus([dev({ last_seen: at(1) })], NOW)).toEqual({ key: "ready", label: "التطبيق مثبّت · الإشعارات مفعّلة", tone: "ok", sub: "iPhone · أمس" });
  });
  it("installed without notifications, or only a browser tab", () => {
    expect(setupStatus([dev({ push: "denied" })], NOW)).toMatchObject({ key: "push-off", label: "الإشعارات متوقفة", tone: "warn" });
    expect(setupStatus([dev({ platform: "android", installed: false, push: "on" })], NOW)).toMatchObject({ key: "browser", label: "من المتصفح", sub: "Android · اليوم" });
  });
  it("judged on his phones: a ready phone wins over a computer tab, and a computer counts only without a phone", () => {
    expect(setupStatus([dev({ platform: "desktop", installed: false, push: "off" }), dev({ last_seen: at(3) })], NOW).key).toBe("ready");
    expect(setupStatus([dev({ platform: "desktop", installed: false, push: "on" }), dev({ installed: false, push: "unsupported", last_seen: at(2) })], NOW).key).toBe("browser");
    expect(setupStatus([dev({ platform: "desktop", installed: true, push: "on" })], NOW).key).toBe("ready");
  });
  it("not seen for STALE_DAYS → «لم يُرَ منذ …», and a phone gone stale no longer counts", () => {
    expect(setupStatus([dev({ last_seen: at(STALE_DAYS) })], NOW)).toMatchObject({ key: "stale", label: "لم يُرَ منذ 7 أيام", tone: "bad" });
    expect(setupStatus([dev({ last_seen: at(STALE_DAYS + 3) }), dev({ platform: "android", installed: false, push: "off", last_seen: at(0) })], NOW).key).toBe("browser");
  });
});

describe("who reads device status", () => {
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  it("the owner and the sales manager read every rep's", async () => {
    state.rows = [{ user_id: ids[1], platform: "android", installed: true, push: "on", last_seen: new Date().toISOString() }];
    const owner = await deviceStatuses({ id: "o", role: "admin" }, ids);
    expect(Object.keys(owner)).toEqual(ids);
    expect(owner[ids[1]].key).toBe("ready");
    expect(state.queries[0].args).toEqual([ids]);
    expect(Object.keys(await deviceStatuses({ id: "m", role: "admin" }, ids))).toEqual(ids);
  });
  it("a rep never reads another rep's devices; only his own", async () => {
    expect(await deviceStatuses({ id: ids[0], role: "sales_rep" }, [ids[1]])).toEqual({});
    expect(state.queries).toHaveLength(0);
    expect(Object.keys(await deviceStatuses({ id: ids[0], role: "sales_rep" }, ids))).toEqual([ids[0]]);
    expect(state.queries[0].args).toEqual([[ids[0]]]);
  });
});

describe("POST /api/my/device", () => {
  const post = (body: unknown) => POST(new Request("http://localhost/api/my/device", { method: "POST", headers: { "user-agent": IPHONE }, body: JSON.stringify(body) }));
  const ok = { device: "0b6f3c2e-6d1a-4c55-9a43-5f1e2d7c8b90", platform: "ios", installed: true, push: "on" };
  it("needs a session", async () => { expect((await post(ok)).status).toBe(401); expect(state.queries).toHaveLength(0); });
  it("refuses a malformed report", async () => {
    state.user = { id: "rep", role: "sales_rep" };
    for (const bad of [{ ...ok, device: "x" }, { ...ok, platform: "windows" }, { ...ok, push: "yes" }, { ...ok, installed: "true" }, null])
      expect((await post(bad)).status).toBe(400);
    expect(state.queries).toHaveLength(0);
  });
  it("records the device for the signed-in user only, whatever the body says", async () => {
    state.user = { id: "rep", role: "sales_rep" };
    expect((await post({ ...ok, user_id: "someone-else" })).status).toBe(200);
    const insert = state.queries.find(q => q.sql.startsWith("INSERT INTO user_devices"))!;
    expect(insert.args).toEqual(["rep", ok.device, "ios", true, "on", IPHONE]);
    expect(state.queries.some(q => q.sql.startsWith("DELETE FROM user_devices WHERE user_id=$1"))).toBe(true);
  });
});
