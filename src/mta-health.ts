import type { Pool, Client } from "pg";

export type MtaHealth={
 pending:number;needsReview:number;oldestPendingSeconds:number|null;
 lastEvidenceAt:string|null;unknownMessages24h:number;
 remoteAccepted24h:number;hardBounces24h:number;
};
/** Safe aggregate only: no email addresses, queue text, passwords or OTP data. */
export async function getMtaHealth(db:Pick<Pool,"query">|Pick<Client,"query">):Promise<MtaHealth>{
 const [q,unknown,events]=await Promise.all([
  db.query(`SELECT
    count(*) FILTER(WHERE processed_at IS NULL AND needs_review=false)::int AS pending,
    count(*) FILTER(WHERE needs_review=true)::int AS needs_review,
    EXTRACT(EPOCH FROM (now()-MIN(received_at) FILTER(
      WHERE processed_at IS NULL AND needs_review=false)))::int AS oldest_age,
    MAX(received_at) AS last_evidence_at
    FROM mail_mta_evidence`),
  db.query(`SELECT count(*)::int AS count FROM mail_messages
    WHERE status='UNKNOWN' AND updated_at>=now()-interval '24 hours'`),
  db.query(`SELECT
    count(*) FILTER(WHERE kind='delivered' AND source='authenticated_mta_agent')::int AS remote_accepted,
    count(*) FILTER(WHERE kind='hard_bounce' AND source='authenticated_mta_agent')::int AS hard_bounces
    FROM mail_delivery_events WHERE created_at>now()-interval '24 hours'`)
 ]);
 const row=q.rows[0],counts=events.rows[0];
 return {
  pending:Number(row.pending),needsReview:Number(row.needs_review),
  oldestPendingSeconds:row.oldest_age===null?null:Number(row.oldest_age),
  lastEvidenceAt:row.last_evidence_at?new Date(row.last_evidence_at).toISOString():null,
  unknownMessages24h:Number(unknown.rows[0].count),
  remoteAccepted24h:Number(counts.remote_accepted),
  hardBounces24h:Number(counts.hard_bounces)
 };
}
export function operationalWarnings(s:MtaHealth):string[]{
 const messages:string[]=[];
 if(s.needsReview>0)messages.push("MTA_EVIDENCE_NEEDS_REVIEW");
 if(s.oldestPendingSeconds!==null&&s.oldestPendingSeconds>600)
  messages.push("MTA_EVIDENCE_BACKLOG_OVER_10_MINUTES");
 if(s.unknownMessages24h>0)messages.push("AMBIGUOUS_QUEUE_MESSAGES");
 return messages;
}
