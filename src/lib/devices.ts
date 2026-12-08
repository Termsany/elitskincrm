import { z } from "zod";
import { query } from "@/lib/db";
import { PLATFORMS, PUSH_STATES, setupStatus, type DeviceRow, type Platform, type PushState, type SetupStatus } from "@/lib/device-status";

/** Devices kept per user; a new one drops the longest unseen. */
const MAX_DEVICES = 10;

/** Body of POST /api/my/device: what lib/push-client.reportDevice sends. */
export const deviceReportSchema = z.object({
  device: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  platform: z.enum(PLATFORMS as [Platform, ...Platform[]]),
  installed: z.boolean(),
  push: z.enum(PUSH_STATES as [PushState, ...PushState[]]),
});

/** Records this device for the signed-in user (a device that changes hands is a new row for the new user). */
export async function saveDevice(userId: string, d: z.infer<typeof deviceReportSchema>, userAgent: string) {
  await query(`INSERT INTO user_devices(user_id, device_id, platform, installed, push, user_agent) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT (user_id, device_id) DO UPDATE SET platform=EXCLUDED.platform, installed=EXCLUDED.installed, push=EXCLUDED.push,
      user_agent=EXCLUDED.user_agent, last_seen_at=now()`, [userId, d.device, d.platform, d.installed, d.push, userAgent.slice(0, 300)]);
  await query(`DELETE FROM user_devices WHERE user_id=$1 AND device_id NOT IN
    (SELECT device_id FROM user_devices WHERE user_id=$1 ORDER BY last_seen_at DESC LIMIT $2)`, [userId, MAX_DEVICES]);
}

/**
 * The setup status (lib/device-status.setupStatus) of each of `userIds`. The owner and the sales manager see anyone's;
 * anyone else only his own, so a rep never reads another rep's devices.
 */
export async function deviceStatuses(viewer: { id: string; role: string }, userIds: string[], now = Date.now()): Promise<Record<string, SetupStatus>> {
  const ids = viewer.role === "admin" ? userIds : userIds.filter(id => id === viewer.id);
  if (!ids.length) return {};
  const rows = (await query<DeviceRow & { user_id: string }>(`SELECT user_id::text user_id, platform, installed, push, to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') last_seen
    FROM user_devices WHERE user_id = ANY($1::uuid[])`, [ids])).rows;
  return Object.fromEntries(ids.map(id => [id, setupStatus(rows.filter(r => r.user_id === id), now)]));
}
