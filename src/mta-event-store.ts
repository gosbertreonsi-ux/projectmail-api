import type { PoolClient } from "pg";
import {mtaEventKey, type MtaEvent} from "./mta-security.js";

export class MtaConflict extends Error {}
export async function applySignedMtaEvents(
 db:PoolClient,agentId:string,events:MtaEvent[]
):Promise<{inserted:number;duplicates:number;hardSuppressions:number}>{
 let inserted=0,duplicates=0,hardSuppressions=0;
 for(const event of events){
   // Lock the corresponding message and require exact RFC Message-ID
   // as recorded by the sending worker. No arbitrary UUID attribution.
   const result=await db.query(`SELECT m.id,m.status,m.provider_id,m.recipient_hash,
      p.account_id FROM mail_messages m JOIN mail_projects p ON p.id=m.project_id
      WHERE m.id=$1 FOR UPDATE OF m`,[event.messageId]);
   const m=result.rows[0] as {id:string;status:string;provider_id:string|null;
     recipient_hash:string;account_id:string|null}|undefined;
   if(!m || !m.account_id || m.status!=="ACCEPTED" ||
       m.provider_id!==event.smtpMessageId)
     throw new MtaConflict("Event does not match an accepted SMTP submission");
   const key=mtaEventKey(agentId,event.eventId);
   const existing=await db.query(`SELECT message_id,kind,diagnostic_code
      FROM mail_delivery_events WHERE provider_event_key=$1`,[key]);
   if(existing.rows.length){
     const prior=existing.rows[0] as {message_id:string;kind:string;diagnostic_code:string|null};
     if(prior.message_id!==m.id||prior.kind!==event.kind||
       (prior.diagnostic_code??null)!==(event.diagnosticCode??null))
       throw new MtaConflict("Conflicting MTA event key");
     duplicates++;continue;
   }
   const saved=await db.query(`INSERT INTO mail_delivery_events
     (account_id,message_id,kind,diagnostic_code,source,provider_event_key)
     VALUES($1,$2,$3,$4,'authenticated_mta_agent',$5)
     ON CONFLICT DO NOTHING RETURNING id`,
     [m.account_id,m.id,event.kind,event.diagnosticCode??null,key]);
   if(!saved.rowCount){duplicates++;continue}
   inserted++;
   if(event.kind==="hard_bounce"||event.kind==="complaint"){
     const blocked=await db.query(`INSERT INTO mail_suppressions
       (account_id,recipient_hash,reason) VALUES($1,$2,$3)
       ON CONFLICT(account_id,recipient_hash) DO NOTHING RETURNING recipient_hash`,
       [m.account_id,m.recipient_hash,event.kind]);
     if(blocked.rowCount)hardSuppressions++;
   }
 }
 return {inserted,duplicates,hardSuppressions};
}
