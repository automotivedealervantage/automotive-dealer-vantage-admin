import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { RuleError } from "@/server/common";

/**
 * Dealer SMTP passwords are encrypted at rest with AES-256-GCM. The key comes
 * from the EMAIL_SECRET_KEY environment variable (same value in the website and
 * the admin app); it is never stored in the database or in Git.
 */
function key(): Buffer {
  const raw = process.env.EMAIL_SECRET_KEY ?? "";
  if (raw.length < 32) throw new MailKeyError();
  return createHash("sha256").update(raw).digest();
}

/** A RuleError, so every form shows this message instead of a generic error. */
export class MailKeyError extends RuleError {
  constructor() {
    super("Email sending is not set up on the server (EMAIL_SECRET_KEY is missing). Add it to the environment settings, then try again.");
  }
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decryptSecret(stored: string): string {
  const [v, iv, tag, data] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("The saved SMTP password cannot be read. Enter it again.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch (e) {
    if (e instanceof MailKeyError) throw e;
    throw new Error("The saved SMTP password cannot be read (the server key changed). Super Admin must enter the password again.");
  }
}
