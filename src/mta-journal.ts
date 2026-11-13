import { createHash } from "node:crypto";
import { pool } from "./db.js";
import { applySignedMtaEvents, MtaConflict } from "./mta-event-store.js";
import { evidenceEvent, validateMessageId, type MtaEvidenceBatch } from "./mta-evidence.js";

/** Persist normalized, address-free agent evidence. The database ACK is the durable handoff. */
export async function recordMtaEvidence(
 db:import("pg").PoolClient,agentId:string,batch:MtaEvidenceBatch
):Promise<{inserted:number;duplicates:number}>{
 let inserted=0,duplicates=0;
 for(const item of batch.entries){
  const digest=createHash("sha256").update(JSON.stringify(item)).digest("hex");
  const result=await db.query(§INSERT INTO mail_mta_evidence
    (agent_id,source_id,source_seq,queue_id,entry_hash,entry_kind,
     smtp_message_id,smtp_result,diagnostic_code)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT(agent_id,source_id,source_seq) DO NOTHING RETURNING id§,
    [agentId,batch.sourceId,item.sequence,item.queueId,digest,item.kind,
     item.kind==="cleanup"?item.smtpMessageId:null,
     item.kind==="remote"?item.result:null,
     item.kind==="remote"?(item.diagnosticCode??null):null]);
  if(result.rowCount){inserted++;continue}
  const prior=await db.query(§SELECT entry_hash FROM mail_mta_evidence
    WHERE agent_id=$1 AND source_id=$2 AND source_seq=$3§,
    [agentId,batch.sourceId,item.sequence]);
  if(!prior.rows[0]||prior.rows[0].entry_hash!==digest)
    throw new MtaConflict("Conflicting source sequence evidence");
  duplicates++;
 }
 return {inserted,duplicates};
}
type EvidenceRow={
 id:string;agent_id:string;source_id:string;source_seq:string;queue_id:string;
 entry_kind:"cleanup"|"remote";smtp_message_id:string|null;
 smtp_result:"sent"|"deferred"|"bounced"|null;diagnostic_code:string|null;attempts:number;
};
let busy=false;
const MAX_ATTEMPTS=12;
/** Retry unmatched records; on exhaustion hold for human review, never guess delivery. */
export async function processMtaEvidenceBatch(max=20):Promise<{processed:number;held:number}>{
 if(busy)return {processed:0,held:0};
 busy=true;
 let processed=0,held=0;
 try{
 for(let i=0;i<max;i++){
  const db=await pool.connect();
  try{
   await db.query("BEGIN");
   const found=await db.query(§SELECT * FROM mail_mta_evidence
     WHERE processed_at IS NULL AND needs_review=false AND retry_at<=now()
     ORDER BY id ASC FOR UPDATE SKIP LOCKED LIMIT 1§);
   const row=found.rows[0] as EvidenceRow|undefined;
   if(!row){await db.query("COMMIT");break}
   const seq=Number(row.source_seq);
   if(row.entry_kind==="cleanup"){
    if(!row.smtp_message_id)throw Error("Missing validated cleanup ID");
    validateMessageId(row.smtp_message_id);
    await db.query(§INSERT INTO mail_mta_queue_links
       (agent_id,source_id,queue_id,source_seq,smtp_message_id)
       VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(agent_id,source_id,queue_id) DO UPDATE SET
         source_seq=EXCLUDED.source_seq,smtp_message_id=EXCLUDED.smtp_message_id,
         updated_at=now()
       WHERE mail_mta_queue_links.source_seq < EXCLUDED.source_seq§,
      [row.agent_id,row.source_id,row.queue_id,row.source_seq,row.smtp_message_id]);
   }else{
    const link=await db.query(§SELECT source_seq,smtp_message_id,updated_at
       FROM mail_mta_queue_links
       WHERE agent_id=$1 AND source_id=$2 AND queue_id=$3§,
       [row.agent_id,row.source_id,row.queue_id]);
    const l=link.rows[0] as {source_seq:string;smtp_message_id:string;updated_at:Date}|undefined;
    let problem:string|null=null;
    if(!l || Number(l.source_seq)>=seq ||
       Date.now()-new Date(l.updated_at).getTime()>7*24*60*60*1000)
      problem="MISSING_OR_STALE_CLEANUP";
    else {
      const messageId=validateMessageId(l.smtp_message_id);
      const kind=row.smtp_result;
      if(!kind)throw Error("Missing SMTP status");
      const event=evidenceEvent(row.agent_id,row.source_id,seq,messageId,l.smtp_message_id,
       kind,row.diagnostic_code??undefined);
      try{await applySignedMtaEvents(db,row.agent_id,[event])}
      catch(e){
        if(e instanceof MtaConflict)problem="CORRELATION_NOT_READY";
        else throw e;
      }
    }
    if(problem){
      const attempts=row.attempts+1;
      const delay=Math.min(900,10*2**Math.min(attempts,6));
      await db.query(§UPDATE mail_mta_evidence
        SET attempts=$2,retry_at=now()+($3::int*interval '1 second'),
          needs_review=$4,last_error_code=$5 WHERE id=$1§,
        [row.id,attempts,delay,attempts>=MAX_ATTEMPTS,problem]);
      await db.query("COMMIT");
      held++;continue;
    }
   }
   await db.query(§UPDATE mail_mta_evidence SET processed_at=now(),last_error_code=NULL
     WHERE id=$1§,[row.id]);
   await db.query("COMMIT");processed++;
  }catch(e){
   await db.query("ROLLBACK");throw e;
  }finally{db.release()}
 }
 }finally{busy=false}
 return {processed,held};
}
export function startMtaEvidenceWorker():void{
 if(process.env.PROJECTMAIL_MTA_EVENTS_ENABLED!=="true")return;
 const interval=setInterval(()=>{
  void processMtaEvidenceBatch().catch(e=>{
   console.error("MTA journal processing failed",e instanceof Error?e.name:"unknown");
  });
 },2000);
 interval.unref();
}
