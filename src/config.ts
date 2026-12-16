import "dotenv/config";
import { hostedPilotErrors } from "./hosted-pilot.js";
if(process.env.PROJECTMAIL_HOSTED_PILOT==="true"){
 const errors=hostedPilotErrors(process.env);
 if(errors.length)throw new Error("Hosted pilot blocked: "+errors.join("; "));
}
import { readSelfHostedSmtpSettings } from "./selfhosted-smtp.js";
export type Driver = "smtp" | "brevo" | "selfhosted_smtp";
function need(name: string): string { const v = process.env[name]; if (!v) throw new Error(`${name} is required`); return v; }
const encryptionKey = need("MAIL_ENCRYPTION_KEY_BASE64");
if (Buffer.from(encryptionKey, "base64").length !== 32) throw new Error("MAIL_ENCRYPTION_KEY_BASE64 requires 32 random bytes in base64");
const otpPepper = need("OTP_PEPPER");
if (Buffer.byteLength(otpPepper, "utf8") < 32 || otpPepper === encryptionKey) throw new Error("Set a distinct 32+ byte OTP_PEPPER");
const driver = (process.env.MAIL_DRIVER ?? "smtp") as Driver;
if (!["smtp","brevo","selfhosted_smtp"].includes(driver)) throw new Error("MAIL_DRIVER must be smtp, brevo or selfhosted_smtp");
if (process.env.NODE_ENV === "production" && driver === "smtp") {
  throw new Error("Plain smtp is local-only; use selfhosted_smtp with verified STARTTLS or an HTTPS provider.");
}
if (driver === "brevo") need("BREVO_API_KEY");
if (driver === "selfhosted_smtp") readSelfHostedSmtpSettings(process.env);
const allowExternalSending = process.env.PROJECTMAIL_ALLOW_EXTERNAL_SENDING === "true";
const limit = Number(process.env.MAX_PROJECT_MESSAGES_PER_MINUTE ?? 30);
const dailyLimit = Number(process.env.MAX_PROJECT_MESSAGES_PER_DAY ?? 100);
if (!Number.isInteger(limit) || limit < 1 || limit > 300 ||
    !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 10000) {
  throw new Error("Invalid message quota");
}
export const config = {
  port: Number(process.env.PORT || 4004),
  databaseUrl: need("DATABASE_URL"), encryptionKey, otpPepper, driver,
  mailFromEmail: need("MAIL_FROM_EMAIL"),
  mailFromName: process.env.MAIL_FROM_NAME || "ProjectMail",
  maxPerMinute: limit, maxPerDay: dailyLimit, allowExternalSending,
};
