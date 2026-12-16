import nodemailer from "nodemailer";
import { config } from "./config.js";
import { readSelfHostedSmtpSettings } from "./selfhosted-smtp.js";
import { rfcMessageId } from "./mta-security.js";
export type Delivery = {to:string;subject:string;text:string;fromEmail?:string;messageId?:string};
export class TransientRejected extends Error {}
export class PermanentRejected extends Error {}
export async function deliver(msg:Delivery): Promise<string> {
  if (config.driver === "brevo") {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method:"POST", signal:AbortSignal.timeout(10_000), headers: {
        "api-key":process.env.BREVO_API_KEY!,"Content-Type":"application/json","Accept":"application/json"
      }, body: JSON.stringify({ sender:{email:msg.fromEmail ?? config.mailFromEmail,name:config.mailFromName},to:[{email:msg.to}],subject:msg.subject,textContent:msg.text })
    });
    if (res.status===429 || res.status>=500) throw new TransientRejected(`Provider rejected request: HTTP ${res.status}`);
    if (res.status!==201) throw new PermanentRejected(`Provider rejected request: HTTP ${res.status}`);
    const body=await res.json() as {messageId?:string};
    return body.messageId ?? "brevo-accepted";
  }
  if(config.driver==="selfhosted_smtp"){
    const s=readSelfHostedSmtpSettings(process.env);
    const transport=nodemailer.createTransport({
      host:s.host,port:s.port,secure:false,requireTLS:true,
      auth:{user:s.username,pass:s.password},
      tls:{servername:s.tlsServername,rejectUnauthorized:true,minVersion:"TLSv1.2"},
      connectionTimeout:10_000,greetingTimeout:10_000,socketTimeout:15_000
    });
    try {
      const info=await transport.sendMail({
        from:{name:config.mailFromName,address:msg.fromEmail ?? config.mailFromEmail},
        envelope:{from:msg.fromEmail ?? config.mailFromEmail,to:msg.to},
        to:msg.to,subject:msg.subject,text:msg.text,
        // Correlate trusted Postfix event logs through RFC 5322 Message-ID.
        ...(msg.messageId ? {messageId:rfcMessageId(msg.messageId,msg.fromEmail ?? config.mailFromEmail)} : {}),
        disableFileAccess:true,disableUrlAccess:true
      });
      if(info.rejected.length||!info.accepted.length)throw new PermanentRejected("SMTP recipient not accepted");
      // This confirms submission into Postfix, not final inbox delivery.
      return info.messageId;
    }catch(error){
      if(error instanceof PermanentRejected)throw error;
      const status=(error as {responseCode?:number})?.responseCode;
      if(typeof status==="number"&&status>=400&&status<500)throw new TransientRejected("SMTP temporary rejection "+status);
      if(typeof status==="number"&&status>=500&&status<600)throw new PermanentRejected("SMTP permanent rejection "+status);
      // Unknown network result => ProjectMail marks UNKNOWN; never blindly retry.
      throw error;
    }finally{transport.close()}
  }
  const smtp = nodemailer.createTransport({host:process.env.SMTP_HOST || "127.0.0.1",port:Number(process.env.SMTP_PORT||1125),secure:process.env.SMTP_SECURE==="true"});
  const info=await smtp.sendMail({from:{name:config.mailFromName,address:msg.fromEmail ?? config.mailFromEmail},to:msg.to,subject:msg.subject,text:msg.text,
    ...(msg.messageId ? {messageId:rfcMessageId(msg.messageId,msg.fromEmail ?? config.mailFromEmail)} : {})});
  return info.messageId;
}
