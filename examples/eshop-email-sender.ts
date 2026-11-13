/**
 * Adaptation for E-Shop's existing backend `sendVerificationCode(email,code)`.
 * Copy the SDK to E-Shop backend (e.g. src/lib/projectmail.ts), then adjust
 * this import. NEVER import the SDK from browser React code.
 *
 * E-Shop keeps the OTP digest and verification decision in E-Shop's DB.
 * This gateway delivers that SAME code; do NOT call /v1/otp/issue as well.
 */
import { createHmac } from "node:crypto";
import { ProjectMailClient } from "../src/sdk/projectmail.js";
const gateway = new ProjectMailClient(process.env.MAIL_API_URL!, process.env.MAIL_API_KEY!);
export async function sendVerificationCode(email:string,code:string):Promise<void>{
  const pepper=process.env.OTP_PEPPER;
  if(!pepper || Buffer.byteLength(pepper)<32)throw new Error("OTP_PEPPER missing");
  // Stable, nonrevealing idempotency key for the two-argument E-Shop interface.
  const digest=createHmac("sha256",pepper).update(email.trim().toLowerCase()+":"+code).digest("hex");
  await gateway.send({
    to:email,template:"otp_code",data:{appName:"E-Shop",code},
    idempotencyKey:`eshop-otp-${digest}`,
  });
  // This resolves after successful queueing, NOT after inbox delivery.
  // E-Shop's registration screen should say 'verification email queued'.
}
