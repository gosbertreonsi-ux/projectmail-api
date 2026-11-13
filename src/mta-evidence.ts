import { createHash } from "node:crypto";
import { z } from "zod";
import { rfcMessageId, type MtaEvent } from "./mta-security.js";

const AGENT=z.string().regex(/^[A-Za-z0-9_-]{3,40}$/);
const SOURCE=z.string().regex(/^[a-zA-Z0-9_-]{4,64}$/);
const QUEUE=z.string().regex(/^[A-F0-9]{5,20}$/);
const ID=z.string().max(254).regex(/^<pm\.([0-9a-f-]{36})@[a-z0-9.-]+>$/);
const SEQ=z.number().int().min(0).safe();
const cleanup=z.object({
 sequence:SEQ,kind:z.literal("cleanup"),queueId:QUEUE,smtpMessageId:ID
}).strict().superRefine((value,ctx)=>{
 try{validateMessageId(value.smtpMessageId)}
 catch{ctx.addIssue({code:"custom",message:"Invalid ProjectMail cleanup Message-ID"})}
});
const remote=z.object({
 sequence:SEQ,kind:z.literal("remote"),queueId:QUEUE,
 result:z.enum(["sent","deferred","bounced"]),
 diagnosticCode:z.string().regex(/^[245]\.[0-9]{1,3}\.[0-9]{1,3}$/).optional()
}).strict().superRefine((v,ctx)=>{
 if(v.result==="bounced" && !v.diagnosticCode?.startsWith("5."))
   ctx.addIssue({code:"custom",message:"Permanent bounce requires authenticated 5.x.x SMTP status"});
});
const BATCH=z.object({
 sourceId:SOURCE,
 entries:z.array(z.discriminatedUnion("kind",[cleanup,remote])).min(1).max(50)
}).strict().superRefine((obj,ctx)=>{
 const seq=obj.entries.map(e=>e.sequence);
 if(new Set(seq).size!==seq.length)ctx.addIssue({code:"custom",message:"Duplicate source sequence"});
 if(seq.some((v,i)=>i>0 && v<=seq[i-1]))ctx.addIssue({code:"custom",message:"Evidence sequence must be strictly increasing"});
});
export type MtaEvidence=z.infer<typeof BATCH>["entries"][number];
export type MtaEvidenceBatch=z.infer<typeof BATCH>;
export function parseEvidenceBatch(raw:Buffer):MtaEvidenceBatch {
 if(raw.length<2 || raw.length>65536)throw Error("Invalid journal body size");
 return BATCH.parse(JSON.parse(raw.toString("utf8")));
}
export function validateMessageId(id:string):string {
 const parsed=ID.parse(id);
 const match=parsed.match(/^<pm\.([0-9a-f-]{36})@([a-z0-9.-]+)>$/)!;
 const expected=rfcMessageId(match[1],"bot@"+match[2]);
 if(expected!==parsed)throw Error("Unrecognized ProjectMail Message-ID");
 return match[1];
}
export function evidenceEvent(agent:string,source:string,sequence:number,
 messageId:string,smtpMessageId:string,result:"sent"|"deferred"|"bounced",
 diagnosticCode?:string):MtaEvent {
 const kind=result==="sent"?"delivered":result==="deferred"?"deferred":"hard_bounce";
 const eventId="journal-"+createHash("sha256").update(agent+"\n"+source+"\n"+sequence).digest("hex");
 return {eventId,messageId,smtpMessageId,kind,...(diagnosticCode?{diagnosticCode}:{})};
}
export function parseTrustedPostfixLine(line:string,sequence:number):MtaEvidence|null {
 if(line.length>8192 || !Number.isSafeInteger(sequence) || sequence<0)return null;
 const clean=line.match(/postfix\/cleanup\[\d+\]: ([A-F0-9]{5,20}): message-id=(<pm\.[0-9a-f-]{36}@[a-z0-9.-]+>)/);
 if(clean){
  try{validateMessageId(clean[2]);return{sequence,kind:"cleanup",queueId:clean[1],smtpMessageId:clean[2]}}
  catch{return null}
 }
 const match=line.match(/postfix\/smtp\[\d+\]: ([A-F0-9]{5,20}): .*?\brelay=([^, ]+),.*?\bstatus=(sent|deferred|bounced) \((.*)\)/);
 if(!match)return null;
 const [,queueId,relay,result,detail]=match;
 if(["none","local","localhost"].includes(relay) ||
   /^(?:127\.|\[127\.|::1|\[::1)/.test(relay))return null;
 const enhanced=detail.match(/\b([245]\.\d{1,3}\.\d{1,3})\b/);
 const diagnosticCode=enhanced?.[1];
 if(result==="bounced" && !diagnosticCode?.startsWith("5."))return null;
 return {sequence,kind:"remote",queueId,result:result as "sent"|"deferred"|"bounced",
  ...(diagnosticCode?{diagnosticCode}:{})};
}
