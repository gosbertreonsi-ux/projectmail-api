import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import pg from "pg";
import {mtaSignature,rfcMessageId} from "../../src/mta-security.ts";
import {hashConsoleToken,newConsoleSessionToken,hashConsolePassword} from "../../src/console-crypto.ts";
import {fingerprint,keyHash,randomProjectKey} from "../../src/security.ts";

const url=process.env.DATABASE_URL,base="http://127.0.0.1:4040";
const secret="ci-test-independent-mta-secret-with-entropy-12345",agent="postfix-test";
if(!url||process.env.NODE_ENV==="production")throw Error("Disposable database required");
async function launch(){
 const child=spawn(process.execPath,["--import","tsx","src/server.ts"],{
 cwd:process.cwd(),env:{...process.env,PORT:"4040",NODE_ENV:"development",
   PROJECTMAIL_ENABLE_CONSOLE_AUTH:"true",CONSOLE_PUBLIC_ORIGIN:base,
   PROJECTMAIL_MTA_EVENTS_ENABLED:"true",PROJECTMAIL_MTA_AGENT_ID:agent,
   PROJECTMAIL_MTA_SHARED_SECRET:secret,SMTP_HOST:"127.0.0.1",SMTP_PORT:"9"},
 stdio:["ignore","pipe","pipe"]});
 let log="";
 child.stderr.on("data",(b:Buffer)=>{log+=b.toString().slice(0,300)});
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw Error("Server exited: "+log.slice(-700));
  try{if((await fetch(base+"/health")).ok)return child}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 child.kill();throw Error("Server not ready: "+log.slice(-700));
}
function body(events:unknown[]){return Buffer.from(JSON.stringify({events}))}
function signed(eventBody:Buffer,options:{nonce?:string;signature?:string;timestamp?:string;agentId?:string}={}){
 const timestamp=options.timestamp??String(Math.floor(Date.now()/1000));
 const nonce=options.nonce??randomBytes(32).toString("hex");
 const signature=options.signature??mtaSignature(secret,timestamp,nonce,eventBody);
 return fetch(base+"/internal/mta/events",{method:"POST",
  headers:{"Content-Type":"application/json",
   "X-PM-MTA-Agent":options.agentId??agent,
   "X-PM-MTA-Timestamp":timestamp,"X-PM-MTA-Nonce":nonce,
   "X-PM-MTA-Signature":signature},
  body:eventBody});
}
test("HMAC-gated ingestion and scoped customer usage across two accounts",async t=>{
 const db=new pg.Client({connectionString:url!});
 await db.connect();t.after(async()=>db.end());
 const suf=randomUUID().slice(0,8);
 const a=randomUUID(),b=randomUUID(),pA=randomUUID(),pB=randomUUID(),u=randomUUID();
 const email="usage-"+suf+"@example.org";
 const keyA=randomProjectKey(),keyB=randomProjectKey();
 await db.query("INSERT INTO mail_accounts(id,slug,display_name,status) VALUES($1,$2,'A','internal'),($3,$4,'B','internal')",
   [a,"mta-a-"+suf,b,"mta-b-"+suf]);
 for(const id of [a,b]){
  await db.query(`INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit)
    VALUES($1,100,1000)`,[id]);
 }
 await db.query(`INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id)
   VALUES($1,$2,'A project',$3,$4),($5,$6,'B project',$7,$8)`,
   [pA,"mta-proja-"+suf,keyHash(keyA),a,pB,"mta-projb-"+suf,keyHash(keyB),b]);
 const accepted=randomUUID(),another=randomUUID();
 const to="bounce-"+suf+"@example.org",originalHash=fingerprint(process.env.OTP_PEPPER!,to);
 const smtpMessageId=rfcMessageId(accepted,"no-reply@example.org");
 for(const [id,projectId,provider,recip] of [
  [accepted,pA,smtpMessageId,originalHash],
  [another,pB,rfcMessageId(another,"no-reply@example.org"),fingerprint(process.env.OTP_PEPPER!,"other-"+suf+"@example.org")]
 ]){
  await db.query(`INSERT INTO mail_messages
    (id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status,provider_id)
    VALUES($1,$2,$3,$4,$5,'b***@example.org','welcome','ACCEPTED',$6)`,
   [id,projectId,"accepted-"+id,createHash("sha256").update(id).digest("hex"),recip,provider]);
 }
 await db.query("INSERT INTO mail_console_users(id,email,password_hash) VALUES($1,$2,$3)",
  [u,email,await hashConsolePassword("integration-password-for-test-only-2026")]);
 await db.query("INSERT INTO mail_account_members(account_id,user_id,email,role) VALUES($1,$2,$3,'owner')",[a,u,email]);
 const token=newConsoleSessionToken();
 await db.query(`INSERT INTO mail_console_sessions(token_hash,user_id,account_id,expires_at,mfa_verified_at)
   VALUES($1,$2,$3,now()+interval '30 minutes',now())`,[hashConsoleToken(token),u,a]);
 const child=await launch();t.after(()=>child.kill());
 const event={eventId:"postfix-remote-"+suf+"-event1",messageId:accepted,smtpMessageId,
   kind:"hard_bounce",diagnosticCode:"5.1.1"};
 const reqBody=body([event]);
 const unauth=await fetch(base+"/internal/mta/events",{method:"POST",
  headers:{"Content-Type":"application/json"},body:reqBody});
 assert.equal(unauth.status,401);
 const stale=await signed(reqBody,{timestamp:String(Math.floor(Date.now()/1000)-400)});
 assert.equal(stale.status,401);
 const wrong=await signed(reqBody,{signature:"0".repeat(64)});
 assert.equal(wrong.status,401);
 const validNonce=randomBytes(32).toString("hex");
 const acceptedResponse=await signed(reqBody,{nonce:validNonce});
 assert.equal(acceptedResponse.status,202);
 assert.equal((await acceptedResponse.json()).inserted,1);
 assert.equal((await signed(reqBody,{nonce:validNonce})).status,409,"replay nonce rejected");
 const dupe=await signed(reqBody);
 assert.equal(dupe.status,202);
 assert.equal((await dupe.json()).duplicates,1);
 const events=await db.query(`SELECT kind,source FROM mail_delivery_events
   WHERE account_id=$1 AND message_id=$2 AND source='authenticated_mta_agent'`,[a,accepted]);
 assert.equal(events.rows.length,1);
 assert.equal(events.rows[0].kind,"hard_bounce");
 assert.equal((await db.query("SELECT 1 FROM mail_suppressions WHERE account_id=$1 AND recipient_hash=$2",[a,originalHash])).rowCount,1);
 assert.equal((await db.query("SELECT 1 FROM mail_suppressions WHERE account_id=$1 AND recipient_hash=$2",[b,originalHash])).rowCount,0);
 const forged=body([{...event,eventId:"postfix-remote-"+suf+"-other",
  smtpMessageId:rfcMessageId(accepted,"no-reply@forged.example.org")}]);
 assert.equal((await signed(forged)).status,409);
 const unsent=randomUUID();
 await db.query(`INSERT INTO mail_messages
    (id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status)
    VALUES($1,$2,$3,$4,$5,'u***@example.org','welcome','QUEUED')`,
   [unsent,pA,"queued-"+unsent,"0".repeat(64),originalHash]);
 assert.equal((await signed(body([{...event,eventId:"postfix-queued-"+suf,
  messageId:unsent,smtpMessageId:rfcMessageId(unsent,"no-reply@example.org")}]))).status,409);
 const cookie="pm_dev_session="+token;
 const usage=await fetch(base+"/console/usage?days=7",{headers:{Cookie:cookie}});
 assert.equal(usage.status,200);
 const report=await usage.json();
 assert.equal(report.suppressedRecipientCount,1);
 assert.ok(report.deliveryEvents.some((x:any)=>x.kind==="hard_bounce"));
 assert.equal(report.policy.hourly_limit,100);
 assert.equal((await fetch(base+"/console/usage?days=90",{headers:{Cookie:cookie}})).status,400);
 assert.equal((await fetch(base+"/console/usage")).status,401);
});
