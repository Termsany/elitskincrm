import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** AES-256-GCM for secrets kept in the database (AI key, push signing key). Key from AI_SETTINGS_SECRET, else CRON_SECRET, else DATABASE_URL. */
const secret = () => {
  const source = process.env.AI_SETTINGS_SECRET || process.env.CRON_SECRET || process.env.DATABASE_URL;
  // no constant key in production: without a server secret, nothing is encrypted or read
  if (!source && process.env.NODE_ENV === "production") throw new Error("secret storage is not configured");
  return createHash("sha256").update(source || "elite-crm").digest();
};
export function encryptSecret(plain: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", secret(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".");
}
export function decryptSecret(stored: string) {
  const [iv, tag, enc] = stored.split(".").map(x => Buffer.from(x, "base64"));
  const d = createDecipheriv("aes-256-gcm", secret(), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
