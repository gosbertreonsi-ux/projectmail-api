import express, {type Request,type Response,type NextFunction} from "express";
import { listMessageHistory, projectHistoryQuery } from "./message-history.js";
import { z } from "zod";
import { config } from "./config.js";
import { pool } from "./db.js";
import { checkSchema } from "./schema-readiness.js";
import { freshId, randomProjectKey, keyHash, normalizedEmail, maskedEmail, fingerprint, seal, issueCode, codeHash, equalDigest, requestHash, bearerProjectKey } from "./security.js";
import { renderTemplate, templates, TemplateInputError, type Template } from "./templates.js";
import { processQueueBatch, startQueueWorker } from "./queue.js";
import type { PoolClient } from "pg";
import consoleRoutes from "./console-routes.js";
import mtaEventsRouter from "./mta-events-router.js";
import { startMtaEvidenceWorker } from "./mta-journal.js";
import { authorizeSender, SenderAuthorizationError, type AccountStatus } from "./sender-authorization.js";

const app=express();
app.disable("x-powered-by");
// Mount raw signed MTA events before the global JSON parser, preserving exact HMAC bytes.
app.use("/internal/mta",mtaEventsRouter);
app.use(express.json({limit:"20kb"}));

const mailSchema=z.object({
  to:z.email().max(254),template:z.enum(templates as [Template,...Template[]]),
  data:z.record(z.string(),z.string().max(10_000)).refine(v=>Object.keys(v).length<=15),
}).strict();
const otpIssueSchema=z.object({email:z.email().max(254),purpose:z.enum(["email_verification","password_reset"]),appName:z.string().trim().min(1).max(80)}).strict();
const otpVerifySchema=z.object({challengeId:z.uuid(),email:z.email().max(254),purpose:z.enum(["email_verification","password_reset"]),code:z.string().regex(/^\d{8}$/)}).strict();

type Project={id:string;slug:string;display_name:string};
type AuthRequest=Request & {project?:Project};
class ApiError extends Error {constructor(public code:number,message:string){super(message);}}
function asyncHandler(fn:(req:AuthRequest,res:Response)=>Promise<void>) {
  return (req:AuthRequest,res:Response,next:NextFunction)=>{void fn(req,res).catch(next);};
}
function idempotency(req:Request):string {
  const s=req.header("idempotency-key")?.trim();
  if(!s || !/^[a-zA-Z0-9._:-]{8,120}$/.test(s)) throw new ApiError(400,"Idempotency-Key header must be 8-120 safe characters");
  return s;
}
function project(req:AuthRequest):Project {
  if(!req.project)throw new ApiError(401,"Unauthorized");
  return req.project;
}
async function authenticate(req:AuthRequest,res:Response,next:NextFunction):Promise<void>{
  try {
    const key=bearerProjectKey(req.header("authorization"));
    if(!key)throw new ApiError(401,"A valid server-side project API key is required");
    const result=await pool.query(`SELECT p.id,p.slug,p.display_name FROM mail_projects p JOIN mail_accounts a ON a.id=p.account_id WHERE p.api_key_hash=$1 AND p.active=true AND a.status IN ('internal','approved')`,[keyHash(key)]);
    if(!result.rows[0])throw new ApiError(401,"Invalid project API key");
    req.project=result.rows[0] as Project;next();
  } catch(e){next(e)}
}
app.get("/health",(_req,res)=>{res.json({ok:true,service:"ProjectMail API",version:"0.1.0"});});
app.get("/ready",asyncHandler(async (_req,res)=>{
  res.setHeader("Cache-Control","no-store");
  try{
    const ready=await checkSchema(pool);
    res.status(ready?200:503).json({ready});
  }catch{res.status(503).json({ready:false})}
}));
app.get("/",(_req,res)=>res.redirect(302,"/console"));
app.use("/console",consoleRoutes);
app.use("/v1",(req:AuthRequest,res,next)=>{
  res.setHeader("Cache-Control","no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  void authenticate(req,res,next);
});

async function locked<T>(projectId:string,fn:(client:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT id FROM mail_projects WHERE id=$1 FOR UPDATE",[projectId]);
    const value=await fn(db);await db.query("COMMIT");return value;
  } catch(e){await db.query("ROLLBACK");throw e} finally{db.release()}
}
async function checkQuota(db:PoolClient,projectId:string,recipientHash:string):Promise<void>{
  // Serialize quota checks for ALL projects in an account. The outer
  // transaction locks the project first; this account lock prevents races
  // across multiple projects using the same customer quota.
  const owner=await db.query(`SELECT a.id,a.status,
      p.hourly_limit,p.daily_limit,p.recipient_hourly_limit,p.paused
    FROM mail_projects project JOIN mail_accounts a ON a.id=project.account_id
    LEFT JOIN mail_account_sending_policies p ON p.account_id=a.id
    WHERE project.id=$1 FOR UPDATE OF a`,[projectId]);
  const policy=owner.rows[0] as {id:string;status:string;hourly_limit:number|null;
    daily_limit:number|null;recipient_hourly_limit:number|null;paused:boolean|null}|undefined;
  if(!policy || policy.paused!==false
      || !["internal","approved"].includes(policy.status)
      || !policy.hourly_limit || !policy.daily_limit)
    throw new ApiError(403,"Account sending policy missing, paused or inactive");
  const hour=await db.query(`SELECT count(*)::int AS used
    FROM mail_messages m JOIN mail_projects pr ON pr.id=m.project_id
    WHERE pr.account_id=$1 AND m.created_at>now()-interval '1 hour'`,[policy.id]);
  if(Number(hour.rows[0].used)>=policy.hourly_limit)
    throw new ApiError(429,"Account hourly email quota reached");
  const accountDay=await db.query(`SELECT count(*)::int AS used
    FROM mail_messages m JOIN mail_projects pr ON pr.id=m.project_id
    WHERE pr.account_id=$1 AND m.created_at>now()-interval '24 hours'`,[policy.id]);
  if(Number(accountDay.rows[0].used)>=policy.daily_limit)
    throw new ApiError(429,"Account daily email quota reached");
  const sameRecipient=await db.query(`SELECT count(*)::int AS used
    FROM mail_messages m JOIN mail_projects pr ON pr.id=m.project_id
    WHERE pr.account_id=$1 AND m.recipient_hash=$2
      AND m.created_at>now()-interval '1 hour'`,[policy.id,recipientHash]);
  if(!policy.recipient_hourly_limit || Number(sameRecipient.rows[0].used)>=policy.recipient_hourly_limit)
    throw new ApiError(429,"Account recipient hourly limit reached");
  const r=await db.query(`SELECT count(*)::int AS used FROM mail_messages WHERE project_id=$1 AND created_at>now()-interval '1 minute'`,[projectId]);
  if(Number(r.rows[0].used)>=config.maxPerMinute) throw new ApiError(429,"Project minute quota reached; try again later");
  const day=await db.query(`SELECT count(*)::int AS used FROM mail_messages WHERE project_id=$1 AND created_at>now()-interval '24 hours'`,[projectId]);
  if(Number(day.rows[0].used)>=config.maxPerDay) throw new ApiError(429,"Project daily mail quota reached");
  const recipient=await db.query(`SELECT count(*)::int AS used FROM mail_messages WHERE project_id=$1 AND recipient_hash=$2 AND created_at>now()-interval '1 hour'`,[projectId,recipientHash]);
  if(Number(recipient.rows[0].used)>=10) throw new ApiError(429,"Recipient hourly mail quota reached");
}
async function queueMessage(db:PoolClient,args:{projectId:string;idempotencyKey:string;digest:string;email:string;template:string;subject:string;text:string;challengeId?:string}):Promise<{id:string;status:string;duplicate:boolean;challengeId:string|null}>{
  // Authorize the project and sender before an email is queued.
  const owner=await db.query(`SELECT p.sender_email,p.account_id,a.status FROM mail_projects p JOIN mail_accounts a ON a.id=p.account_id WHERE p.id=$1 AND p.active=true`,[args.projectId]);
  if(!owner.rows[0])throw new ApiError(403,"Project sending disabled");
  const accountId=owner.rows[0].account_id as string;
  const accountStatus=owner.rows[0].status as AccountStatus;
  const verified=accountStatus==="approved" ? await db.query(`SELECT domain FROM mail_sender_domains WHERE account_id=$1 AND status='verified'`,[accountId]) : {rows:[] as Array<{domain:string}>};
  let fromEmail:string;
  try {
    fromEmail=authorizeSender({
      accountStatus,configuredEmail:owner.rows[0].sender_email as string|null,
      defaultInternalEmail:config.mailFromEmail,
      verifiedDomains:verified.rows.map((row:{domain:string})=>row.domain),
      allowExternalSending:config.allowExternalSending
    });
  } catch(error) {
    if(error instanceof SenderAuthorizationError)throw new ApiError(403,"Project sender not authorized");
    throw error;
  }
  const recipientHash=fingerprint(config.otpPepper,args.email);
  const blocked=await db.query(`SELECT 1 FROM mail_suppressions WHERE account_id=$1 AND recipient_hash=$2`,[accountId,recipientHash]);
  if(blocked.rows.length)throw new ApiError(422,"Recipient suppressed for this account");
  const previous=await db.query(`SELECT id,status,request_digest,challenge_id FROM mail_messages WHERE project_id=$1 AND idempotency_key=$2`,[args.projectId,args.idempotencyKey]);
  if(previous.rows[0]) {
    const m=previous.rows[0];if(m.request_digest!==args.digest)throw new ApiError(409,"Idempotency key reused for different content");
    return {id:m.id,status:m.status,duplicate:true,challengeId:m.challenge_id};
  }
  await checkQuota(db,args.projectId,recipientHash);
  const id=freshId();
  const ciphertext=seal(JSON.stringify({to:args.email,subject:args.subject,text:args.text,fromEmail}),config.encryptionKey);
  const senderDomain=fromEmail.split("@").at(-1)?.toLowerCase() ?? "";
  await db.query(`INSERT INTO mail_messages(id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,encrypted_payload,challenge_id,sender_domain)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[id,args.projectId,args.idempotencyKey,args.digest,recipientHash,maskedEmail(args.email),args.template,ciphertext,args.challengeId??null,senderDomain]);
  return {id,status:"QUEUED",duplicate:false,challengeId:args.challengeId??null};
}
app.get("/v1/project",asyncHandler(async(req,res)=>{res.json({project:{slug:project(req).slug,name:project(req).display_name}});}));
app.get("/v1/templates",(_req,res)=>{res.json({templates});});
app.post("/v1/messages",asyncHandler(async(req,res)=>{
  const p=project(req), data=mailSchema.parse(req.body),key=idempotency(req);
  const recipient=normalizedEmail(data.to);
  const rendered=renderTemplate(data.template,data.data);
  const digest=requestHash(config.otpPepper,{recipient,template:data.template,data:data.data});
  const job=await locked(p.id,db=>queueMessage(db,{projectId:p.id,idempotencyKey:key,digest,email:recipient,template:data.template,...rendered}));
  res.status(202).json({messageId:job.id,status:job.status,duplicate:job.duplicate,note:"Accepted into queue; inbox delivery is not confirmed"});
  if(!job.duplicate)void processQueueBatch().catch(()=>console.error("Queue processing failed"));
}));
app.get("/v1/messages",asyncHandler(async(req,res)=>{
  const filters=projectHistoryQuery.parse(req.query);
  res.setHeader("Cache-Control","no-store");
  res.json(await listMessageHistory(pool,{projectId:project(req).id},filters));
}));
app.get("/v1/messages/:id",asyncHandler(async(req,res)=>{
  const messageId=z.uuid().parse(req.params.id),p=project(req);
  const r=await pool.query(`SELECT id,template,recipient_mask,status,attempts,created_at,updated_at,failure_reason,provider_id
    FROM mail_messages WHERE id=$1 AND project_id=$2`,[messageId,p.id]);
  if(!r.rows[0])throw new ApiError(404,"Message not found");
  res.setHeader("Cache-Control","no-store");res.json({message:r.rows[0],note:"ACCEPTED means provider acceptance, not inbox delivery"});
}));
app.get("/v1/stats",asyncHandler(async(req,res)=>{
  res.setHeader("Cache-Control","no-store");
  const r=await pool.query(`SELECT status,count(*)::int AS count FROM mail_messages WHERE project_id=$1 GROUP BY status`,[project(req).id]);
  res.json({statusCounts:r.rows});
}));
app.post("/v1/otp/issue",asyncHandler(async(req,res)=>{
  const p=project(req),input=otpIssueSchema.parse(req.body),key=idempotency(req);
  const email=normalizedEmail(input.email), emailHash=fingerprint(config.otpPepper,email);
  const digest=requestHash(config.otpPepper,{email,purpose:input.purpose,appName:input.appName});
  const result=await locked(p.id,async db=>{
    const prev=await db.query(`SELECT m.id,m.status,m.request_digest,m.challenge_id,
      CASE WHEN c.consumed_at IS NULL AND c.invalidated_at IS NULL AND c.attempts<5
        THEN GREATEST(0,FLOOR(EXTRACT(EPOCH FROM c.expires_at-now())))::int ELSE 0 END AS remaining
      FROM mail_messages m LEFT JOIN mail_otp_challenges c ON c.id=m.challenge_id AND c.project_id=m.project_id
      WHERE m.project_id=$1 AND m.idempotency_key=$2`,[p.id,key]);
    if(prev.rows[0]) {
      if(prev.rows[0].request_digest!==digest)throw new ApiError(409,"Idempotency key reused for different content");
      return {messageId:prev.rows[0].id,challengeId:prev.rows[0].challenge_id,duplicate:true,status:prev.rows[0].status,expiresInSeconds:prev.rows[0].remaining??0};
    }
    const recent=await db.query(`SELECT count(*)::int AS used,max(created_at) AS last FROM mail_otp_challenges
      WHERE project_id=$1 AND email_hash=$2 AND purpose=$3 AND created_at>now()-interval '15 minutes'`,[p.id,emailHash,input.purpose]);
    const n=recent.rows[0];
    if(Number(n.used)>=3)throw new ApiError(429,"Too many codes requested; try again later");
    if(n.last && Date.now()-new Date(n.last).getTime()<60_000)throw new ApiError(429,"Wait 60 seconds before requesting another code");
    const challengeId=freshId(),code=issueCode();
    const {subject,text}=renderTemplate("otp_code",{code,appName:input.appName});
    await db.query(`UPDATE mail_otp_challenges SET invalidated_at=now() WHERE project_id=$1 AND email_hash=$2 AND purpose=$3 AND consumed_at IS NULL AND invalidated_at IS NULL`,[p.id,emailHash,input.purpose]);
    await db.query(`INSERT INTO mail_otp_challenges(id,project_id,email_hash,purpose,code_hash,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')`,[challengeId,p.id,emailHash,input.purpose,codeHash(config.otpPepper,challengeId,emailHash,input.purpose,code)]);
    const job=await queueMessage(db,{projectId:p.id,idempotencyKey:key,digest,email,template:"otp_code",subject,text,challengeId});
    return {messageId:job.id,challengeId,duplicate:false,status:job.status,expiresInSeconds:600};
  });
  res.status(202).json(result);
  if(!result.duplicate)void processQueueBatch().catch(()=>console.error("Queue processing failed"));
}));
app.post("/v1/otp/verify",asyncHandler(async(req,res)=>{
  const p=project(req),input=otpVerifySchema.parse(req.body),emailHash=fingerprint(config.otpPepper,input.email);
  const db=await pool.connect();let verified=false;
  try {
    await db.query("BEGIN");
    const r=await db.query(`SELECT * FROM mail_otp_challenges WHERE id=$1 AND project_id=$2 FOR UPDATE`,[input.challengeId,p.id]);
    const c=r.rows[0];
    if(c && c.email_hash===emailHash && c.purpose===input.purpose && !c.consumed_at && !c.invalidated_at && new Date(c.expires_at).getTime()>Date.now() && c.attempts<5){
      const actual=codeHash(config.otpPepper,c.id,emailHash,input.purpose,input.code);
      verified=equalDigest(c.code_hash,actual);
      await db.query(`UPDATE mail_otp_challenges SET attempts=attempts+1,consumed_at=CASE WHEN $2::boolean THEN now() ELSE consumed_at END WHERE id=$1`,[c.id,verified]);
    }
    await db.query("COMMIT");
  } catch(e){await db.query("ROLLBACK");throw e} finally{db.release()}
  res.setHeader("Cache-Control","no-store");res.status(verified?200:400).json({verified});
}));
app.use((err:unknown,_req:Request,res:Response,next:NextFunction)=>{
  if(res.headersSent){next(err);return;}
  if(err instanceof ApiError){if(err.code===401)res.setHeader("WWW-Authenticate",'Bearer realm="ProjectMail"');res.status(err.code).json({error:err.message});return}
  if(err instanceof TemplateInputError){res.status(400).json({error:"Invalid template fields"});return}
  const parserError=err as {type?:string}|null;
  if(parserError?.type==="entity.parse.failed"){res.status(400).json({error:"Invalid JSON"});return}
  if(parserError?.type==="entity.too.large"){res.status(413).json({error:"Request body too large"});return}
  if(err instanceof z.ZodError){res.status(400).json({error:"Invalid request",issues:err.issues.map(i=>({path:i.path.join("."),message:i.message}))});return}
  // Never log request body, credentials, recipient, plaintext OTP or encrypted payload.
  console.error("Mail API request failed",err instanceof Error?err.name:"unknown");
  res.status(500).json({error:"Internal server error"});
});
// Production starts neither HTTP nor workers until the exact migration ledger is verified.
if(process.env.NODE_ENV==="production"){
  let ready=false;
  try{ready=await checkSchema(pool)}catch{}
  if(!ready){
    console.error("ProjectMail startup blocked: dedicated schema unavailable or migration ledger mismatch");
    await pool.end();
    process.exit(1);
  }
}
// Operator-requested, single-recipient smoke test. No public trigger or reusable API key.
async function pilotSelfTest(testId:string){
  if(!/^[a-f0-9]{32}$/.test(testId))throw Error("Invalid pilot test ID");
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    await db.query(`INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id)
      SELECT $1,'pilot-delivery-check','Pilot delivery check',$2,id FROM mail_accounts
      WHERE status='internal' AND slug='projectmail-internal'
      ON CONFLICT(slug) DO NOTHING RETURNING id`,[freshId(),keyHash(randomProjectKey())]);
    const project=await db.query(`SELECT p.id FROM mail_projects p JOIN mail_accounts a ON a.id=p.account_id
      WHERE p.slug='pilot-delivery-check' AND a.slug='projectmail-internal' AND a.status='internal'
      AND p.sender_email IS NULL AND p.active=true FOR UPDATE OF p`);
    if(project.rowCount!==1)throw Error("No internal test project");
    const projectId=project.rows[0].id;
    const idempotencyKey="pilot-test-"+testId;
    const email=normalizedEmail(config.mailFromEmail);
    const subject="ProjectMail delivery test";
    const text="This is the requested ProjectMail pilot delivery check. No action is needed.";
    await queueMessage(db,{projectId,idempotencyKey,email,subject,text,template:"custom_text",
      digest:requestHash(config.otpPepper,{email,subject,text})});
    await db.query("COMMIT");
  }catch(error){await db.query("ROLLBACK");throw error}
  finally{db.release()}
}
if(process.env.PROJECTMAIL_HOSTED_PILOT==="true" && process.env.PROJECTMAIL_PILOT_TEST_ID){
  await pilotSelfTest(process.env.PROJECTMAIL_PILOT_TEST_ID).catch(()=>console.error("Pilot self-test could not be queued"));
}
startQueueWorker();
startMtaEvidenceWorker();
app.listen(config.port,"0.0.0.0",()=>console.log(`ProjectMail API listening on :${config.port}`));
