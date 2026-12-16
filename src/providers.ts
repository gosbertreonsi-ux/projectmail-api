import nodemailer from "nodemailer";
import { config } from "./config.js";
import { readSelfHostedSmtpSettings } from "./selfhosted-smtp.js";
import { rfcMessageId } from "./mta-security.js";
export type Delivery = {to:string;subject:string;text:string;fromEmail?:string;messageId?:string};
import { assertBrevoResponse, classifySmtpError, assertSmtpSender, PermanentRejected } from "./delivery-policy.js";
export { TransientRejected, PermanentRejected } from "./delivery-policy.js";
export async function deliver(msg:Delivery): Promise<string> {
  if (config.driver === "brevo") {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method:"POST", redirect:"error", signal:AbortSignal.timeout(10_000), headers: {
        "api-key":process.env.BREVO_API_KEY!,"Content-Type":"application/json","Accept":"application/json"
      }, body: JSON.stringify({ sender:{email:msg.fromEmail ?? config.mailFromEmail,name:config.mailFromName},to:[{email:msg.to}],subject:msg.subject,textContent:msg.text })
    });
    assertBrevoResponse(res.status);
    // HTTP 201 is acceptance even if the optional response body is unreadable.
    const body: unknown = await res.json().catch(() => null);
    const id = (body as {messageId?:unknown} | null)?.messageId;
    return typeof id === "string" && id.length > 0 && id.length <= 500 ? id : "brevo-accepted";
  }
  if(config.driver==="selfhosted_smtp"){
    const s=readSelfHostedSmtpSettings(process.env);
    assertSmtpSender(msg.fromEmail ?? config.mailFromEmail,s.username);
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
      throw classifySmtpError(error);
    }finally{transport.close()}
  }
  const smtp = nodemailer.createTransport({
    host:process.env.SMTP_HOST || "127.0.0.1",port:Number(process.env.SMTP_PORT||1125),
    secure:process.env.SMTP_SECURE==="true",
    connectionTimeout:10_000,greetingTimeout:10_000,socketTimeout:15_000
  });
  try {
    const info=await smtp.sendMail({from:{name:config.mailFromName,address:msg.fromEmail ?? config.mailFromEmail},to:msg.to,subject:msg.subject,text:msg.text,
      ...(msg.messageId ? {messageId:rfcMessageId(msg.messageId,msg.fromEmail ?? config.mailFromEmail)} : {}),
      disableFileAccess:true,disableUrlAccess:true});
    if(info.rejected.length || !info.accepted.length)throw new PermanentRejected("SMTP recipient not accepted");
    return info.messageId;
  }catch(error){throw classifySmtpError(error)}finally{smtp.close()}
}
