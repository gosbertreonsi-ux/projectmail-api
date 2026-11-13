import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { applyTrustedFeedback, feedbackEventKey } from "../../src/delivery-feedback.ts";
import { fingerprint, keyHash, randomProjectKey } from "../../src/security.ts";

const url=process.env.DATABASE_URL;
const base="http://127.0.0.1:4030";
if(!url||process.env.NODE_ENV==="production")
  throw Error("Disposable nonproduction ProjectMail PostgreSQL is required");

async function start(){
 const child=spawn(process.execPath,["--import","tsx","src/server.ts"],{
  cwd:process.cwd(),
  env:{...process.env,PORT:"4030",CONSOLE_PUBLIC_ORIGIN:base,
   NODE_ENV:"development",PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"false",
   SMTP_HOST:"127.0.0.1",SMTP_PORT:"9"},
  stdio:["ignore","pipe","pipe"]
 });
 let stderr="";
 child.stderr.on("data",(b:Buffer)=>{stderr+=b.toString().slice(0,800)});
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw Error("Test mail API terminated "+stderr.slice(-800));
  try{if((await fetch(base+"/health")).ok)return child}catch{}
  await new Promise(ok=>setTimeout(ok,100));
 }
 child.kill();throw Error("Test mail API not ready "+stderr.slice(-800));
}
async function createAccount(db:pg.PoolClient,slug:string,limit:number){
 const id=randomUUID();
 await db.query("INSERT INTO mail_accounts(id,slug,display_name,status) VALUES($1,$2,'Test mail account','internal')",[id,slug]);
 await db.query(`INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit)
   VALUES($1,$2,100)`,[id,limit]);
 return id;
}
async function project(db:pg.PoolClient,accountId:string,slug:string){
 const id=randomUUID(),key=randomProjectKey();
 await db.query(`INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id)
    VALUES($1,$2,'Test project',$3,$4)`,[id,slug,keyHash(key),accountId]);
 return {id,key};
}
async function send(key:string,to:string,id:string){
 const response=await fetch(base+"/v1/messages",{
  method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json",
    "Idempotency-Key":id},
  body:JSON.stringify({to,template:"welcome",data:{appName:"ProjectMail Integration"}})
 });
 return {status:response.status,data:await response.json().catch(()=>({}))};
}
test("trusted MTA feedback suppresses hard bounces and account limits span projects",async t=>{
 const pool=new pg.Pool({connectionString:url});
 t.after(async()=>pool.end());
 const db=await pool.connect();
 t.after(()=>db.release());
 const suffix=randomUUID().slice(0,8);
 const a=await createAccount(db,"limit-a-"+suffix,2);
 const b=await createAccount(db,"limit-b-"+suffix,5);
 const a1=await project(db,a,"limit-a1-"+suffix);
 const a2=await project(db,a,"limit-a2-"+suffix);
 const b1=await project(db,b,"limit-b1-"+suffix);
 const target="bounce-"+suffix+"@example.org";
 const msg=randomUUID(),hash=fingerprint(process.env.OTP_PEPPER!,target);
 await db.query(`INSERT INTO mail_messages
   (id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status)
   VALUES($1,$2,$3,$4,$5,'b***@example.org','welcome','ACCEPTED')`,
   [msg,a1.id,"trusted-"+suffix,"a".repeat(64),hash]);
 const event={eventId:"trusted-dsn-"+suffix+"-1",messageId:msg,kind:"hard_bounce" as const,diagnosticCode:"5.1.1"};
 const tx=await pool.connect();
 try {
  await tx.query("BEGIN");
  const result=await applyTrustedFeedback(tx,[event]);
  assert.deepEqual(result,{inserted:1,duplicates:0});
  const duplicate=await applyTrustedFeedback(tx,[event]);
  assert.deepEqual(duplicate,{inserted:0,duplicates:1});
  await tx.query("COMMIT");
 }catch(e){await tx.query("ROLLBACK");throw e}finally{tx.release()}
 const blocked=await db.query("SELECT reason FROM mail_suppressions WHERE account_id=$1 AND recipient_hash=$2",[a,hash]);
 assert.equal(blocked.rows[0].reason,"hard_bounce");
 const logged=await db.query(`SELECT e.kind,e.source
   FROM mail_delivery_events e WHERE e.provider_event_key=$1`,[feedbackEventKey(event.eventId)]);
 assert.equal(logged.rows.length,1);
 assert.equal(logged.rows[0].source,"trusted_mta_manual");
 const child=await start();
 t.after(()=>child.kill());
 const blockedSend=await send(a2.key,target,"blocked-"+suffix);
 assert.equal(blockedSend.status,422,"Rejected before attempting SMTP");
 const differentAccount=await send(b1.key,target,"otheracct-"+suffix);
 assert.equal(differentAccount.status,202,"Account-level suppression must not affect another customer");
 const first=await send(a1.key,"first-"+suffix+"@example.org","id1-"+suffix);
 assert.equal(first.status,202);
 const second=await send(a2.key,"second-"+suffix+"@example.org","id2-"+suffix);
 assert.equal(second.status,429,"Account hourly quota shared by two projects (one historical + one new)");
 const pause=await db.query("UPDATE mail_account_sending_policies SET paused=true WHERE account_id=$1 RETURNING paused",[a]);
 assert.equal(pause.rows[0].paused,true);
 const pausedSend=await send(a2.key,"paused-"+suffix+"@example.org","paused-"+suffix);
 assert.equal(pausedSend.status,403);
 // Test a second verified manual report for another kind without suppression.
 const softId=randomUUID(),softRecipient="soft-"+suffix+"@example.org";
 await db.query(`INSERT INTO mail_messages
  (id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status)
  VALUES($1,$2,$3,$4,$5,'s***@example.org','welcome','ACCEPTED')`,
  [softId,a1.id,"soft-"+suffix,"b".repeat(64),fingerprint(process.env.OTP_PEPPER!,softRecipient)]);
 const t2=await pool.connect();
 try{
  await t2.query("BEGIN");
  const feedback=await applyTrustedFeedback(t2,[{eventId:"trusted-soft-"+suffix,messageId:softId,kind:"soft_bounce",diagnosticCode:"4.4.1"}]);
  assert.equal(feedback.inserted,1);
  await t2.query("COMMIT");
 }catch(e){await t2.query("ROLLBACK");throw e}finally{t2.release()}
 const noSuppression=await db.query("SELECT 1 FROM mail_suppressions WHERE account_id=$1 AND recipient_hash=$2",
   [a,fingerprint(process.env.OTP_PEPPER!,softRecipient)]);
 assert.equal(noSuppression.rowCount,0);
});
