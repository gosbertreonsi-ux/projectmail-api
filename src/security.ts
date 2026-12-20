import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

export const freshId = (): string => randomUUID();
export const randomProjectKey = (): string => "pmk_" + randomBytes(32).toString("base64url");
export const keyHash = (key: string): string => createHash("sha256").update(key).digest("hex");
export function normalizedEmail(value: string): string { return value.trim().toLowerCase(); }
export function fingerprint(secret: string, email: string): string {
  return createHmac("sha256", secret).update(normalizedEmail(email)).digest("hex");
}
export function maskedEmail(email: string): string {
  const [local, domain] = normalizedEmail(email).split("@");
  return `${local?.slice(0, 1) ?? "?"}***@${domain ?? "unknown"}`;
}
export function seal(plaintext: string, base64Key: string): string {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) throw new Error("MAIL_ENCRYPTION_KEY_BASE64 must decode to 32 bytes");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(x => x.toString("base64url")).join(".");
}
export function unseal(blob: string, base64Key: string): string {
  const [iv, tag, data, extra] = blob.split(".");
  const key = Buffer.from(base64Key, "base64");
  if (!iv || !tag || data === undefined || extra !== undefined || key.length !== 32 || !/^[A-Za-z0-9_-]{16}$/.test(iv) || !/^[A-Za-z0-9_-]{22}$/.test(tag) || !/^[A-Za-z0-9_-]*$/.test(data)) throw new Error("Invalid encrypted payload");
  const nonce = Buffer.from(iv, "base64url"), authTag = Buffer.from(tag, "base64url");
  if (nonce.length !== 12 || authTag.length !== 16) throw new Error("Invalid encrypted payload");
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
export function issueCode(): string { return randomInt(0, 100_000_000).toString().padStart(8, "0"); }
export function codeHash(secret: string, id: string, emailHash: string, purpose: string, code: string): string {
  return createHmac("sha256", secret).update([id, emailHash, purpose, code].join(":"), "utf8").digest("hex");
}
export function equalDigest(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const x = Buffer.from(a, "hex"), y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}
export function requestHash(secret: string, payload: unknown): string {
  return createHmac("sha256", secret).update(JSON.stringify(payload)).digest("hex");
}

export function bearerProjectKey(header: string | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9._~-]{30,150})$/i.exec(header ?? "");
  return match?.[1] ?? null;
}
