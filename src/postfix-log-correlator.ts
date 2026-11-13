import { createHash } from "node:crypto";
import { rfcMessageId, type MtaEvent } from "./mta-security.js";

type Mapping={id:string;smtpMessageId:string};
export type Candidate={queueId:string;event:MtaEvent};

/**
 * Stage-only, fail-closed Postfix log parser for outgoing remote SMTP.
 * Untrusted inbound logs must never be fed here. Requires an operator-owned,
 * read-only local Postfix log source, never a public API or user-supplied text.
 * Does NOT parse inbound DSNs or FBL complaints.
 */
export class PostfixLogCorrelator {
  private readonly queue=new Map<string,Mapping>();
  parse(line:string):Candidate|null {
    if(line.length>8192)return null;
    const clean=line.match(/postfix\/cleanup\[\d+\]: ([A-F0-9]{5,20}): message-id=(<pm\.([0-9a-f-]{36})@[a-z0-9.-]+>)/);
    if(clean){
      const [,queueId,rfcId,messageId]=clean;
      try {
        const at=rfcId.lastIndexOf("@");
        const expected=rfcMessageId(messageId,"robot"+rfcId.slice(at,-1));
        if(expected===rfcId){
          if(this.queue.size>=25000)this.queue.clear(); // Fail closed on overflow.
          this.queue.set(queueId,{id:messageId,smtpMessageId:rfcId});
        }
      }catch{}
      return null;
    }
    const match=line.match(/postfix\/smtp\[\d+\]: ([A-F0-9]{5,20}): .*?\brelay=([^, ]+),.*?\bstatus=(sent|bounced|deferred) \((.*)\)/);
    if(!match)return null;
    const [,queueId,relay,status,diagnostic]=match;
    const mapping=this.queue.get(queueId);
    if(!mapping || relay==="none" || relay==="local" || /^(?:127\.|localhost|\[127\.|::1)/.test(relay))return null;
    let kind:MtaEvent["kind"];
    let diagnosticCode:string|undefined;
    if(status==="sent") kind="delivered";
    else if(status==="deferred") kind="deferred";
    else {
      // Do NOT automatically suppress on an unclassified or 4xx bounce.
      // Require a permanent 5xx SMTP reply in a trusted outgoing smtp log.
      const reply=diagnostic.match(/\b(5\d\d)(?:\s+|\-)(5\.\d{1,3}\.\d{1,3})?/);
      if(!reply)return null;
      kind="hard_bounce";
      if(reply[2])diagnosticCode=reply[2];
    }
    if(!diagnosticCode){
      const matchCode=diagnostic.match(/\b([245]\.\d{1,3}\.\d{1,3})\b/);
      if(matchCode)diagnosticCode=matchCode[1];
    }
    const eventId="postfix-"+createHash("sha256").update(queueId+"\n"+status+"\n"+diagnostic).digest("hex");
    if(status==="sent"||status==="bounced")this.queue.delete(queueId);
    return {queueId,event:{eventId,messageId:mapping.id,smtpMessageId:mapping.smtpMessageId,
      kind,...(diagnosticCode?{diagnosticCode}:{})}};
  }
}
