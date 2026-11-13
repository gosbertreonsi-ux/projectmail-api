import test from "node:test";
import assert from "node:assert/strict";
import { createHash,randomBytes,randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { mtaSignature,rfcMessageId } from "../../src/mta-security.ts";
import { fingerprint, keyHash, randomProjectKey } from "../../src/security.ts";
import { newConsoleSessionToken,hashConsoleToken,hashConsolePassword } from "../../src/console-crypto.ts";

if(!process.env.DATABASE_URL || process.env.NODE_ENV==="production")
 throw Error("Disposable ProjectMail test database required");
const base="http://127.0.0.1:4060";
const secret="disposable-signed-mta-journal-test-secret-2026-unique",agent="postfix-journal";
async function server(){
 const child=spawn(process.execPath,["--import","tsx","src/server.ts"],{
  cwd:process.cwd(),env:{...process.env,NODE_ENV:"development",PORT:"4060",
   PROJECTMAIL_ENABLE_CONSOLE_AUTH:"true",CONSOLE_PUBLIC_ORIGIN:base,
   PROJECTMAIL_MTA_EVENTS_ENABLED:"true",PROJECTMAIL_MTA_AGENT_ID:agent,
   PROJECTMAIL_MTA_SHARED_SECRET:secret,MAIL_DRIVER:"smtp",
   SMTP_HOST:"127.0.0.1",SMTP_PORT:"9"},
  stdio:["ignore","pipe","pipe"]
 });
 let out="";
 child.stderr.on("data",(b:Buffer)=>{out+=b.toString().slice(0,400)});
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw Error("Server exited: "+out.slice(-600));
  try{if((await fetch(base+"/health")).ok)return child}catch{}
  await new Promise(done=>setTimeout(done,100));
 }
 child.kill();throw Error("Server not ready: "+out.slice(-600));
}
type Entry={sequence:number;kind:string;queueId:string;smtpMessageId?:string;
 result?:string;diagnosticCode?:string};
function raw(sourceId:string,entries:Entry[]){
 return Buffer.from(JSON.stringify({sourceId,entries}));
}
async function post(body:Buffer,options:{nonce?:string;signature?:string}={}){
 const timestamp=String(Math.floor(Date.now()/1000));
 const nonce=options.nonce??randomBytes(32).toString("hex");
 const signature=options.signature??mtaSignature(secret,timestamp,nonce,body);
 return fetch(base+"/internal/mta/logs",{
  method:"POST",headers:{"Content-Type":"application/json","X-PM-MTA-Agent":agent,
    "X-PM-MTA-Timestamp":timestamp,"X-PM-MTA-Nonce":nonce,
    "X-PM-MTA-Signature":signature},
  body
 });
}
async function until(check:()=>Promise<boolean>,times=100){
 for(let i=0;i<times;i++){
  if(await check())return;
  await new Promise(done=>setTimeout(done,100));
 }
 throw Error("Evidence status did not become ready");
}
test("durably journal authenticated sanitized Postfix lines, detect replay and monitor",async t=>{
 const db=new pg.Client({connectionString:process.env.DATABASE_URL});
 await db.connect();t.after(async()=>db.end());
 const suffix=randomUUID().slice(0,8);
 const source="journal-"+suffix;
 const accountId=randomUUID(),projectId=randomUUID(),messageId=randomUUID();
 const recipient="bounce-"+suffix+"@example.org";
 const smtpMessageId=rfcMessageId(messageId,"no-reply@example.org");
 await db.query("INSERT INTO mail_accounts(id,slug,display_name,status) VALUES($1,$2,'Journal Test','internal')",
  [accountId,"journal-"+suffix]);
 await db.query("INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit) VALUES($1,20,100)",[accountId]);
 await db.query(`INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id)
  VALUES($1,$2,'Test',$3,$4)`,
  [projectId,"journal-app-"+suffix,keyHash(randomProjectKey()),accountId]);
 await db.query(`INSERT INTO mail_messages
  (id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status,provider_id)
  VALUES($1,$2,$3,$4,$5,'b***@example.org','welcome','ACCEPTED',$6)`,
  [
   messageId,projectId,"journal-msg-"+suffix,createHash("sha256").update(messageId).digest("hex"),
   fingerprint(process.env.OTP_PEPPER!,recipient),smtpMessageId
  ]);
 const child=await server();t.after(()=>child.kill());
 const batch=raw(source,[
  {sequence:10,kind:"cleanup",queueId:"ABC12345",smtpMessageId},
  {sequence:11,kind:"remote",queueId:"ABC12345",result:"bounced",diagnosticCode:"5.1.1"}
 ]);
 const unsigned=await fetch(base+"/internal/mta/logs",{method:"POST",headers:{"Content-Type":"application/json"},body:batch});
 assert.equal(unsigned.status,401);
 assert.equal((await post(batch,{signature:"0".repeat(64)})).status,401);
 const nonce=randomBytes(32).toString("hex");
 const saved=await post(batch,{nonce});
 assert.equal(saved.status,202);
 const ack=await saved.json();
 assert.equal(ack.durable,true);
 assert.equal(ack.inserted,2);
 assert.equal((await post(batch,{nonce})).status,409);
 const dup=await post(batch);
 assert.equal(dup.status,202);
 assert.equal((await dup.json()).duplicates,2);
 const changed=raw(source,[{sequence:10,kind:"cleanup",queueId:"ABC12346",smtpMessageId}]);
 assert.equal((await post(changed)).status,409);
 await until(async()=>{
  const p=await db.query("SELECT count(*)::int AS ready FROM mail_mta_evidence WHERE agent_id=$1 AND source_id=$2 AND processed_at IS NOT NULL",[agent,source]);
  return Number(p.rows[0].ready)===2;
 });
 const mapping=await db.query("SELECT smtp_message_id FROM mail_mta_queue_links WHERE agent_id=$1 AND source_id=$2 AND queue_id='ABC12345'",[agent,source]);
 assert.equal(mapping.rows[0].smtp_message_id,smtpMessageId);
 const bounce=await db.query(`SELECT kind FROM mail_delivery_events
  WHERE message_id=$1 AND source='authenticated_mta_agent'`,[messageId]);
 assert.deepEqual(bounce.rows.map(x=>x.kind),["hard_bounce"]);
 const suppression=await db.query("SELECT reason FROM mail_suppressions WHERE account_id=$1 AND recipient_hash=$2",
  [accountId,fingerprint(process.env.OTP_PEPPER!,recipient)]);
 assert.equal(suppression.rows[0].reason,"hard_bounce");
 // An unpaired remote status is held and retried rather than guessed.
 const orphan=await post(raw(source,[{sequence:50,kind:"remote",queueId:"FFF77777",result:"sent"}]));
 assert.equal(orphan.status,202);
 await until(async()=>{
  const p=await db.query("SELECT attempts FROM mail_mta_evidence WHERE agent_id=$1 AND source_id=$2 AND source_seq=50",[agent,source]);
  return Number(p.rows[0]?.attempts||0)>=1;
 });
 await db.query("UPDATE mail_mta_evidence SET attempts=11,retry_at=now() WHERE agent_id=$1 AND source_id=$2 AND source_seq=50",
  [agent,source]);
 await until(async()=>{
  const p=await db.query("SELECT needs_review FROM mail_mta_evidence WHERE agent_id=$1 AND source_id=$2 AND source_seq=50",[agent,source]);
  return p.rows[0]?.needs_review===true;
 });
 const u=randomUUID(),email="journal-owner-"+suffix+"@example.org";
 await db.query("INSERT INTO mail_console_users(id,email,password_hash) VALUES($1,$2,$3)",
  [u,email,await hashConsolePassword("journal-testing-private-long-passphrase")]);
 const internal=(await db.query("SELECT id FROM mail_accounts WHERE slug='projectmail-internal'")).rows[0].id;
 await db.query("INSERT INTO mail_account_members(account_id,user_id,email,role) VALUES($1,$2,$3,'owner')",
  [internal,u,email]);
 const token=newConsoleSessionToken();
 await db.query(`INSERT INTO mail_console_sessions(token_hash,user_id,account_id,expires_at,mfa_verified_at)
  VALUES($1,$2,$3,now()+interval '1 hour',now())`,[hashConsoleToken(token),u,internal]);
 const ops=await fetch(base+"/console/operations",{headers:{Cookie:"pm_dev_session="+token}});
 assert.equal(ops.status,200);
 const results=await ops.json();
 assert.ok(results.snapshot.needsReview>=1);
 assert.ok(results.alerts.includes("MTA_EVIDENCE_NEEDS_REVIEW"));
});
