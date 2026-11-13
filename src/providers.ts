import nodemailer from "nodemailer";
import { config } from "./config.js";
export type Delivery = {to:string;subject:string;text:string};
export class TransientRejected extends Error {}
export class PermanentRejected extends Error {}
export async function deliver(msg:Delivery): Promise<string> {
  if (config.driver === "brevo") {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method:"POST", signal:AbortSignal.timeout(10_000), headers: {
        "api-key":process.env.BREVO_API_KEY!,"Content-Type":"application/json","Accept":"application/json"
      }, body: JSON.stringify({ sender:{email:config.mailFromEmail,name:config.mailFromName},to:[{email:msg.to}],subject:msg.subject,textContent:msg.text })
    });
    if (res.status===429 || res.status>=500) throw new TransientRejected(`Provider rejected request: HTTP ${res.status}`);
    if (res.status!==201) throw new PermanentRejected(`Provider rejected request: HTTP ${res.status}`);
    const body=await res.json() as {messageId?:string};
    return body.messageId ?? "brevo-accepted";
  }
  const smtp = nodemailer.createTransport({host:process.env.SMTP_HOST || "127.0.0.1",port:Number(process.env.SMTP_PORT||1025),secure:process.env.SMTP_SECURE==="true"});
  const info=await smtp.sendMail({from:{name:config.mailFromName,address:config.mailFromEmail},to:msg.to,subject:msg.subject,text:msg.text});
  return info.messageId;
}
