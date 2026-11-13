import express, { Router, type Request, type Response, type NextFunction } from "express";
import { pool } from "./db.js";
import { nonceDigest, verifySignedMtaRequest, verifySignedMtaEnvelope } from "./mta-security.js";
import { parseEvidenceBatch } from "./mta-evidence.js";
import { recordMtaEvidence } from "./mta-journal.js";
import { applySignedMtaEvents, MtaConflict } from "./mta-event-store.js";

const router=Router();
const enabled=process.env.PROJECTMAIL_MTA_EVENTS_ENABLED==="true";
const agent=process.env.PROJECTMAIL_MTA_AGENT_ID??"";
const secret=process.env.PROJECTMAIL_MTA_SHARED_SECRET??"";
if(enabled){
 if(!/^[A-Za-z0-9_-]{3,40}$/.test(agent) || secret.length<32 ||
    secret===process.env.OTP_PEPPER || secret===process.env.MAIL_ENCRYPTION_KEY_BASE64)
   throw Error("Signed MTA ingestion requires distinct PROJECTMAIL_MTA_AGENT_ID and 32+ character secret");
}
router.use((_req,res,next)=>{
 res.setHeader("Cache-Control","no-store");
 if(!enabled){res.status(404).json({error:"Not found"});return}
 next();
});
router.post("/events",express.raw({type:"application/json",limit:"64kb"}),
  (req:Request,res:Response,next:NextFunction)=>{
    void (async()=>{
      const raw=req.body;
      if(!Buffer.isBuffer(raw)){res.status(415).json({error:"JSON bytes required"});return}
      let verified:ReturnType<typeof verifySignedMtaRequest>;
      try{
        verified=verifySignedMtaRequest({
          raw,agentId:req.header("x-pm-mta-agent"),
          timestamp:req.header("x-pm-mta-timestamp"),
          nonce:req.header("x-pm-mta-nonce"),
          signature:req.header("x-pm-mta-signature"),
          secret,expectedAgent:agent
        });
      }catch{
        // No secret/origin/body information in authentication responses.
        res.status(401).json({error:"Unauthorized MTA event"});return;
      }
      const db=await pool.connect();
      try{
        await db.query("BEGIN");
        const inserted=await db.query(`INSERT INTO mail_mta_ingest_requests(nonce_hash,agent_id,events_count)
          VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING nonce_hash`,
          [nonceDigest(verified.agentId,verified.nonce),verified.agentId,verified.events.length]);
        if(!inserted.rowCount){
          await db.query("ROLLBACK");
          res.status(409).json({error:"Replayed MTA request"});return;
        }
        const result=await applySignedMtaEvents(db,verified.agentId,verified.events);
        await db.query("COMMIT");
        res.status(202).json({accepted:true,...result});
      }catch(e){
        await db.query("ROLLBACK");
        if(e instanceof MtaConflict){res.status(409).json({error:"MTA event correlation conflict"});return}
        throw e;
      }finally{db.release()}
    })().catch(next);
  });
router.post("/logs",express.raw({type:"application/json",limit:"64kb"}),
 (req:Request,res:Response,next:NextFunction)=>{
   void (async()=>{
    const raw=req.body;
    if(!Buffer.isBuffer(raw)){res.status(415).json({error:"JSON bytes required"});return}
    let authenticated:ReturnType<typeof verifySignedMtaEnvelope>;
    let batch:ReturnType<typeof parseEvidenceBatch>;
    try{
      authenticated=verifySignedMtaEnvelope({
        raw,agentId:req.header("x-pm-mta-agent"),
        timestamp:req.header("x-pm-mta-timestamp"),
        nonce:req.header("x-pm-mta-nonce"),
        signature:req.header("x-pm-mta-signature"),
        secret,expectedAgent:agent
      });
    }catch{res.status(401).json({error:"Unauthorized MTA evidence"});return}
    try{batch=parseEvidenceBatch(raw)}
    catch{res.status(400).json({error:"Invalid sanitized evidence"});return}
    const db=await pool.connect();
    try{
      await db.query("BEGIN");
      const reserved=await db.query(`INSERT INTO mail_mta_ingest_requests(nonce_hash,agent_id,events_count)
        VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING nonce_hash`,
        [nonceDigest(authenticated.agentId,authenticated.nonce),authenticated.agentId,batch.entries.length]);
      if(!reserved.rowCount){
        await db.query("ROLLBACK");
        res.status(409).json({error:"Replayed MTA evidence request"});return;
      }
      const result=await recordMtaEvidence(db,authenticated.agentId,batch);
      await db.query("COMMIT");
      res.status(202).json({durable:true,...result});
    }catch(error){
      await db.query("ROLLBACK");
      if(error instanceof MtaConflict){
        res.status(409).json({error:"Conflicting MTA source evidence"});return;
      }
      throw error;
    }finally{db.release()}
   })().catch(next);
 });

export default router;
