import { createHash } from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "pg";

const eventSchema=z.object({
  eventId:z.string().min(8).max(128).regex(/^[A-Za-z0-9_.:@-]+$/),
  messageId:z.uuid(),
  kind:z.enum(["hard_bounce","soft_bounce","complaint"]),
  diagnosticCode:z.string().max(20).regex(/^[245]\.[0-9]{1,3}\.[0-9]{1,3}$/).optional()
}).strict();
const batchSchema=z.object({events:z.array(eventSchema).min(1).max(200)}).strict();
export type TrustedFeedbackEvent=z.infer<typeof eventSchema>;

export function parseTrustedFeedback(input:unknown):TrustedFeedbackEvent[]{
  return batchSchema.parse(input).events;
}
export function feedbackEventKey(eventId:string):string{
  // Unique idempotency key for events originating from our own trusted MTA.
  if(!/^[A-Za-z0-9_.:@-]{8,128}$/.test(eventId))throw Error("Invalid event ID");
  return createHash("sha256").update("trusted-mta-manual-v1:"+eventId).digest("hex");
}
/**
 * Called ONLY from operator-only CLI after an authenticated and inspected MTA
 * artifact has been converted to a structured event. Never expose to the public.
 * No recipient/sender addresses or plaintext message bodies are accepted.
 */
export async function applyTrustedFeedback(db:PoolClient,events:TrustedFeedbackEvent[]){
  let inserted=0,duplicates=0;
  for(const event of events){
    const r=await db.query(`SELECT m.id,m.recipient_hash,p.account_id
      FROM mail_messages m JOIN mail_projects p ON p.id=m.project_id
      WHERE m.id=$1 AND m.status IN ('ACCEPTED','UNKNOWN') FOR UPDATE OF m`,[event.messageId]);
    if(!r.rows[0])throw new Error("Unknown ProjectMail message ID; abort trusted feedback import");
    const {id,recipient_hash,account_id}=r.rows[0] as {
      id:string;recipient_hash:string;account_id:string|null};
    if(!account_id)throw new Error("Message owner not found; abort feedback import");
    const digest=feedbackEventKey(event.eventId);
    const prior=await db.query(`SELECT message_id,kind
      FROM mail_delivery_events WHERE provider_event_key=$1`,[digest]);
    if(prior.rows.length){
      if(prior.rows[0].message_id!==id || prior.rows[0].kind!==event.kind)
        throw new Error("MTA event key reused for another message or status");
      duplicates++;continue;
    }
    const persisted=await db.query(`INSERT INTO mail_delivery_events
      (account_id,message_id,kind,diagnostic_code,source,provider_event_key)
      VALUES($1,$2,$3,$4,'trusted_mta_manual',$5)
      ON CONFLICT (provider_event_key) DO NOTHING RETURNING id`,
      [account_id,id,event.kind,event.diagnosticCode??null,digest]);
    if(!persisted.rowCount){duplicates++;continue}
    inserted++;
    if(event.kind==="hard_bounce"||event.kind==="complaint"){
      // Suppress the account's ORIGINAL recipient hash, never a user-supplied address.
      await db.query(`INSERT INTO mail_suppressions(account_id,recipient_hash,reason)
        VALUES($1,$2,$3) ON CONFLICT(account_id,recipient_hash) DO NOTHING`,
        [account_id,recipient_hash,event.kind]);
    }
  }
  return {inserted,duplicates};
}
