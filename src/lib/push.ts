import webpush from "web-push";
import { z } from "zod";
import { query } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/secret-box";
import { levelOf, pushTitle } from "@/lib/notification-levels";
import { notificationHref } from "@/lib/notification-links";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const defaultDb: Db = { query: (sql, params) => query(sql, params ?? []) };

export type VapidKeys = { publicKey: string; privateKey: string };

/** Push services of the browsers we support; the server only ever posts to these (no request into other hosts). */
const PUSH_HOST_SUFFIXES = ["fcm.googleapis.com", "android.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
export function isPushEndpoint(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some(s => host === s || host.endsWith(`.${s}`));
}

const b64url = (min: number, max: number) => z.string().min(min).max(max).regex(/^[A-Za-z0-9_-]+={0,2}$/);
/** Body of POST /api/push/subscribe: the browser's PushSubscription.toJSON(). */
export const pushSubscribeSchema = z.object({
  endpoint: z.string().max(2048).refine(isPushEndpoint),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: b64url(80, 120), auth: b64url(16, 40) }),
});
export const pushUnsubscribeSchema = z.object({ endpoint: z.string().max(2048).refine(isPushEndpoint) });

export function pushSubject() {
  const email = (process.env.ADMIN_NOTIFY_EMAIL || "").trim();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? `mailto:${email}` : "https://crm.eliteskinsa.com";
}

let cached: VapidKeys | null = null;
/**
 * The VAPID key pair. VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY win when both are set; otherwise a pair is generated on first
 * use and kept in push_settings (private key encrypted). If the stored key can no longer be decrypted (the encryption
 * secret changed), a new pair replaces it and the old subscriptions, which were bound to the old key, are dropped.
 */
export async function getVapidKeys(db: Db = defaultDb): Promise<VapidKeys> {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim(), envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPub && envPriv) return { publicKey: envPub, privateKey: envPriv };
  if (cached) return cached;
  const row = (await db.query("SELECT public_key, private_key_enc FROM push_settings WHERE id=1")).rows[0] as { public_key: string; private_key_enc: string } | undefined;
  if (row) {
    try { cached = { publicKey: row.public_key, privateKey: decryptSecret(row.private_key_enc) }; return cached; }
    catch {
      console.error("push: stored VAPID key cannot be decrypted — generating a new pair; devices must enable notifications again");
      const k = webpush.generateVAPIDKeys();
      await db.query("UPDATE push_settings SET public_key=$1, private_key_enc=$2, created_at=now() WHERE id=1", [k.publicKey, encryptSecret(k.privateKey)]);
      await db.query("DELETE FROM push_subscriptions");
      cached = k; return k;
    }
  }
  const k = webpush.generateVAPIDKeys();
  await db.query("INSERT INTO push_settings(id, public_key, private_key_enc) VALUES (1,$1,$2) ON CONFLICT (id) DO NOTHING", [k.publicKey, encryptSecret(k.privateKey)]);
  cached = null;
  return getVapidKeys(db); // another process may have inserted first; use whatever is stored
}

export type PushPayload = { title: string; body: string; url: string; tag: string };
export type PushSub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
/** Sends one push; resolves on success, throws an error carrying `statusCode` on a refusal (web-push's WebPushError). */
export type PushSender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string,
  options: { vapidDetails: VapidKeys & { subject: string }; TTL: number; urgency: "high" | "normal"; timeout: number }) => Promise<unknown>;
export const webPushSender: PushSender = (sub, payload, options) => webpush.sendNotification(sub, payload, options);

/** Rows that come back from the claim, with whether the user should still get them on the phone. */
export type ClaimedRow = { id: string; user_id: string; kind: string; message: string; action_url: string | null; task_id: string | null; plan_id: string | null; role: string; deliver: boolean };

/**
 * Takes up to $1 notifications not yet sent to phones (oldest first; rows locked by a concurrent run are skipped) and
 * marks them sent in the same statement, so two runs never push one row twice. Only unread, un-snoozed notifications
 * of active users created in the last two hours are delivered; older ones are just marked.
 */
export const CLAIM_SQL = `
WITH picked AS (
  SELECT id FROM task_notifications WHERE pushed_at IS NULL ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED
)
UPDATE task_notifications n SET pushed_at = now()
FROM picked p, users u
WHERE n.id = p.id AND u.id = n.user_id
RETURNING n.id, n.user_id, n.kind, n.message, n.action_url, n.task_id, n.plan_id, u.role,
  (u.active AND NOT n.is_read AND n.created_at > now() - interval '2 hours'
   AND (n.snoozed_until IS NULL OR n.snoozed_until <= now())) AS deliver`;

export const BODY_MAX = 300;
export function payloadFor(row: Pick<ClaimedRow, "kind" | "message" | "action_url" | "task_id" | "plan_id" | "role">): PushPayload {
  const body = row.message.length > BODY_MAX ? `${row.message.slice(0, BODY_MAX - 1)}…` : row.message;
  return { title: pushTitle(row.kind), body, url: notificationHref(row, row.role === "sales_rep" ? "sales_rep" : "admin"), tag: row.kind };
}

/** Subscriptions refused this many times in a row are dropped. */
export const MAX_FAILS = 30;
export type SendOutcome = { sent: number; failed: number; removed: number };

/** Sends each (subscription, payload) pair and records the outcome on the subscriptions: 404/410 delete them. */
export async function sendPushes(pairs: { sub: PushSub; payload: PushPayload; urgency: "high" | "normal" }[], keys: VapidKeys,
  db: Db = defaultDb, send: PushSender = webPushSender): Promise<SendOutcome> {
  const ok = new Set<string>(), gone = new Set<string>(), fail = new Map<string, number>();
  const vapidDetails = { ...keys, subject: pushSubject() };
  for (let i = 0; i < pairs.length; i += 20) {
    await Promise.all(pairs.slice(i, i + 20).map(async ({ sub, payload, urgency }) => {
      if (gone.has(sub.id)) return;
      try {
        await send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { vapidDetails, TTL: 86400, urgency, timeout: 15000 });
        ok.add(sub.id);
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.add(sub.id);
        else { fail.set(sub.id, (fail.get(sub.id) ?? 0) + 1); console.error("push send failed", status ?? (e as Error).message); }
      }
    }));
  }
  const okIds = [...ok].filter(id => !gone.has(id)), goneIds = [...gone], failIds = [...fail.keys()].filter(id => !gone.has(id) && !ok.has(id));
  if (okIds.length) await db.query("UPDATE push_subscriptions SET last_ok_at=now(), fail_count=0 WHERE id = ANY($1::uuid[])", [okIds]);
  if (goneIds.length) await db.query("DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[])", [goneIds]);
  let removed = goneIds.length;
  if (failIds.length) {
    await db.query("UPDATE push_subscriptions SET fail_count=fail_count+1 WHERE id = ANY($1::uuid[])", [failIds]);
    removed += (await db.query("DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[]) AND fail_count >= $2", [failIds, MAX_FAILS])).rowCount ?? 0;
  }
  const sent = pairs.filter(p => ok.has(p.sub.id)).length;
  return { sent, failed: pairs.length - sent, removed };
}

/** One dispatch round: claim pending notifications, push them to the owners' subscriptions. */
export async function dispatchPending({ db = defaultDb, send = webPushSender, limit = 200, keys }: { db?: Db; send?: PushSender; limit?: number; keys?: () => Promise<VapidKeys> } = {}) {
  const rows = (await db.query(CLAIM_SQL, [limit])).rows as ClaimedRow[];
  const due = rows.filter(r => r.deliver);
  const empty = { claimed: rows.length, delivered: due.length, sent: 0, failed: 0, removed: 0 };
  if (!due.length) return empty;
  const subs = (await db.query("SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1::uuid[])",
    [[...new Set(due.map(r => r.user_id))]])).rows as PushSub[];
  if (!subs.length) return empty;
  const byUser = new Map<string, PushSub[]>();
  for (const s of subs) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);
  const pairs = due.flatMap(r => (byUser.get(r.user_id) ?? []).map(sub => ({ sub, payload: payloadFor(r), urgency: levelOf(r.kind) === "important" ? "high" as const : "normal" as const })));
  const outcome = await sendPushes(pairs, await (keys ?? (() => getVapidKeys(db)))(), db, send);
  return { ...empty, ...outcome };
}

/** A test notification to every device of one user. */
export async function sendTestPush(userId: string, db: Db = defaultDb, send: PushSender = webPushSender) {
  const subs = (await db.query("SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id=$1", [userId])).rows as PushSub[];
  if (!subs.length) return { devices: 0, sent: 0, failed: 0, removed: 0 };
  const payload: PushPayload = { title: "إشعار تجريبي", body: "تعمل إشعارات الجوال على هذا الجهاز.", url: "/account", tag: "push_test" };
  const outcome = await sendPushes(subs.map(sub => ({ sub, payload, urgency: "high" as const })), await getVapidKeys(db), db, send);
  return { devices: subs.length, ...outcome };
}
