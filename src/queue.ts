import { pool } from "./db.js";
import { config } from "./config.js";
import { unseal } from "./security.js";
import { deliver, TransientRejected, PermanentRejected, type Delivery } from "./providers.js";

let ticking = false;
export async function processQueueBatch(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    // A lease that expires after a crash is UNKNOWN rather than auto-retried:
    // a provider may have accepted the email before the process died.
    // All completion writes are fenced by PROCESSING status and attempt number.
    await pool.query(`UPDATE mail_messages SET status='UNKNOWN', encrypted_payload=NULL, lease_until=NULL,
      failure_reason='Worker interrupted after send started; manual provider reconciliation required',updated_at=now()
      WHERE status='PROCESSING' AND lease_until < now()`);
    // Managed OTPs that cannot be verified must not be dispatched or retried.
    // Application-owned OTP templates have no challenge_id and are unaffected.
    await pool.query(`UPDATE mail_messages m SET status='FAILED', encrypted_payload=NULL,
      lease_until=NULL,failure_reason='OTP challenge no longer valid',updated_at=now()
      WHERE m.status IN ('QUEUED','RETRY') AND m.challenge_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM mail_otp_challenges c WHERE c.id=m.challenge_id
        AND c.project_id=m.project_id AND c.expires_at>now() AND c.consumed_at IS NULL
        AND c.invalidated_at IS NULL AND c.attempts<5)`);
    for(let i=0;i<8;i++) {
      // Do not dispatch queued work for revoked keys, suspended accounts or
      // unverified external From domains. Operators must reconcile held jobs.
      const result = await pool.query(`WITH next_job AS (
        SELECT m.id FROM mail_messages m
        JOIN mail_projects p ON p.id=m.project_id AND p.active=true
        JOIN mail_accounts a ON a.id=p.account_id
        JOIN mail_account_sending_policies policy ON policy.account_id=a.id AND policy.paused=false
        WHERE m.status IN ('QUEUED','RETRY') AND m.next_attempt_at<=now()
        AND (m.challenge_id IS NULL OR EXISTS (SELECT 1 FROM mail_otp_challenges c
          WHERE c.id=m.challenge_id AND c.project_id=m.project_id AND c.expires_at>now()
            AND c.consumed_at IS NULL AND c.invalidated_at IS NULL AND c.attempts<5))
        AND NOT EXISTS (SELECT 1 FROM mail_suppressions s WHERE s.account_id=a.id AND s.recipient_hash=m.recipient_hash)
        AND (a.status='internal' OR (
          a.status='approved' AND $1::boolean AND EXISTS (
            SELECT 1 FROM mail_sender_domains d
            WHERE d.account_id=a.id AND d.status='verified'
              AND d.domain=m.sender_domain
              AND m.sender_domain=split_part(lower(p.sender_email),'@',2)
          )
        ))
        ORDER BY m.created_at FOR UPDATE OF m SKIP LOCKED LIMIT 1
      ) UPDATE mail_messages m SET status='PROCESSING', attempts=m.attempts+1,
        lease_until=now()+interval '45 seconds',updated_at=now()
        FROM next_job WHERE m.id=next_job.id
        RETURNING m.id,m.attempts,m.encrypted_payload`,[config.allowExternalSending]);
      const job = result.rows[0] as {id:string;attempts:number;encrypted_payload:string}|undefined;
      if (!job) break;
      try {
        const payload=JSON.parse(unseal(job.encrypted_payload,config.encryptionKey)) as Delivery;
        const providerId=await deliver({...payload,messageId:job.id});
        // ACCEPTED means provider accepted it, not confirmed inbox delivery.
        await pool.query(`UPDATE mail_messages SET status='ACCEPTED',provider_id=$2,
          encrypted_payload=NULL,lease_until=NULL,failure_reason=NULL,updated_at=now() WHERE id=$1 AND status='PROCESSING' AND attempts=$3`,[job.id,providerId,job.attempts]);
      } catch(e) {
        const reason=e instanceof Error?e.message:"Delivery failed";
        if (e instanceof TransientRejected && job.attempts<5) {
          const delay=Math.min(300,5*2**job.attempts);
          await pool.query(`UPDATE mail_messages SET status='RETRY',next_attempt_at=now()+($2::int*interval '1 second'),
            lease_until=NULL,failure_reason=$3,updated_at=now() WHERE id=$1 AND status='PROCESSING' AND attempts=$4`,[job.id,delay,reason.slice(0,250),job.attempts]);
        } else if (e instanceof TransientRejected || e instanceof PermanentRejected) {
          await pool.query(`UPDATE mail_messages SET status='FAILED',encrypted_payload=NULL,
            lease_until=NULL,failure_reason=$2,updated_at=now() WHERE id=$1 AND status='PROCESSING' AND attempts=$3`,[job.id,reason.slice(0,250),job.attempts]);
        } else {
          // Timeouts are ambiguous; do not blindly resend or log payload.
          await pool.query(`UPDATE mail_messages SET status='UNKNOWN',encrypted_payload=NULL,
            lease_until=NULL,failure_reason='Provider result ambiguous; manual review required',updated_at=now() WHERE id=$1 AND status='PROCESSING' AND attempts=$2`,[job.id,job.attempts]);
        }
      }
    }
  } finally { ticking=false; }
}
export function startQueueWorker(): void {
  const interval=setInterval(()=>{void processQueueBatch().catch(()=>console.error("Queue processing failed"));},1500);
  interval.unref();
}
