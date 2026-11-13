import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const EVENT=z.object({
 eventId:z.string().min(8).max(128).regex(/^[A-Za-z0-9_.:@-]+$/),
 messageId:z.uuid(),
 smtpMessageId:z.string().max(254).regex(/^<pm\.[0-9a-f-]{36}@[a-z0-9.-]+>$/),
 kind:z.enum(["delivered","deferred","hard_bounce","soft_bounce","complaint"]),
 diagnosticCode:z.string().max(20).regex(/^[245]\.[0-9]{1,3}\.[0-9]{1,3}$/).optional()
}).strict().superRefine((value,ctx)=>{
 if(!value.smtpMessageId.startsWith("<pm."+value.messageId+"@"))
  ctx.addIssue({code:"custom",message:"SMTP Message-ID does not match ProjectMail UUID"});
});
const BATCH=z.object({events:z.array(EVENT).min(1).max(50)}).strict();
export type MtaEvent=z.infer<typeof EVENT>;
export function parseMtaEvents(raw:Buffer):MtaEvent[]{
 if(raw.length<2||raw.length>65536)throw Error("Invalid MTA payload size");
 return BATCH.parse(JSON.parse(raw.toString("utf8"))).events;
}
export function mtaEventKey(agentId:string,eventId:string):string{
 return createHash("sha256").update("projectmail-mta-v1:"+agentId+":"+eventId).digest("hex");
}
export function nonceDigest(agentId:string,nonce:string):string{
 return createHash("sha256").update(agentId+":"+nonce).digest("hex");
}
export function mtaSignature(secret:string,timestamp:string,nonce:string,raw:Buffer):string{
 return createHmac("sha256",secret)
   .update("projectmail-mta-v1\n"+timestamp+"\n"+nonce+"\n")
   .update(raw).digest("hex");
}
export function verifySignedMtaEnvelope(input:{
 raw:Buffer; agentId:unknown; timestamp:unknown; nonce:unknown; signature:unknown;
 secret:string; expectedAgent:string; nowMs?:number;
}):{agentId:string;nonce:string;events:MtaEvent[]}{
 const {raw,secret,expectedAgent}=input;
 if(typeof input.agentId!=="string"||input.agentId!==expectedAgent
   || !/^[A-Za-z0-9_-]{3,40}$/.test(input.agentId))throw Error("Invalid MTA credentials");
 if(typeof input.timestamp!=="string"|| !/^[0-9]{10,11}$/.test(input.timestamp))
   throw Error("Invalid MTA timestamp");
 if(typeof input.nonce!=="string"|| !/^[a-f0-9]{64}$/.test(input.nonce))
   throw Error("Invalid MTA nonce");
 if(typeof input.signature!=="string"|| !/^[a-f0-9]{64}$/.test(input.signature))
   throw Error("Invalid MTA signature");
 const timestamp=Number(input.timestamp);
 const nowMs=input.nowMs??Date.now();
 if(!Number.isSafeInteger(timestamp) || Math.abs(timestamp*1000-nowMs)>300_000)
   throw Error("Stale MTA request");
 if(raw.length<2||raw.length>65536)throw Error("Invalid MTA body");
 const valid=mtaSignature(secret,input.timestamp,input.nonce,raw);
 if(!timingSafeEqual(Buffer.from(valid,"hex"),Buffer.from(input.signature,"hex")))
   throw Error("MTA signature does not match");
 return {agentId:input.agentId,nonce:input.nonce};
}
export function rfcMessageId(messageId:string,fromEmail:string):string {
 if(!z.uuid().safeParse(messageId).success)throw Error("Invalid ProjectMail message ID");
 const domain=fromEmail.toLowerCase().split("@")[1];
 if(!domain || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain))
   throw Error("Invalid sender domain");
 return "<pm."+messageId+"@"+domain+">";
}

export function verifySignedMtaRequest(input:Parameters<typeof verifySignedMtaEnvelope>[0]):{
  agentId:string;nonce:string;events:MtaEvent[]
}{
 const envelope=verifySignedMtaEnvelope(input);
 return {...envelope,events:parseMtaEvents(input.raw)};
}
