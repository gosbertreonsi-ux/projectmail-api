import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { hashConsolePassword } from "../../src/console-crypto.ts";
import { totpCode } from "../../src/console-mfa.ts";

const base="http://127.0.0.1:4020";
if(!process.env.DATABASE_URL || process.env.NODE_ENV==="production")
  throw Error("Use a disposable nonproduction PostgreSQL database");

async function req(path:string,body?:object,cookie?:string,more:Record<string,string>={}){
 const headers:Record<string,string>={};
 if(body!==undefined){headers["Content-Type"]="application/json";headers.Origin=base}
 Object.assign(headers,more);
 if(cookie)headers.Cookie=cookie;
 const response=await fetch(base+path,{method:body===undefined?"GET":"POST",headers,
   body:body===undefined?undefined:JSON.stringify(body)});
 const data=response.status===204?{}:await response.json().catch(()=>({}));
 return {response,data};
}
async function boot(){
 const child=spawn(process.execPath,["--import","tsx","src/server.ts"],{
  cwd:process.cwd(),env:{...process.env,PORT:"4020",
   NODE_ENV:"development",PROJECTMAIL_ENABLE_CONSOLE_AUTH:"true",CONSOLE_PUBLIC_ORIGIN:base},
  stdio:["ignore","pipe","pipe"]
 });
 let output="";
 child.stderr.on("data",(b:Buffer)=>{output+=b.toString().slice(0,600)});
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw Error("Server exited "+output.slice(-900));
  try{if((await fetch(base+"/health")).ok)return child}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 child.kill();throw Error("Server not ready "+output.slice(-900));
}
async function user(db:pg.Client,accountId:string,email:string){
 const userId=randomUUID();
 await db.query("INSERT INTO mail_console_users(id,email,password_hash) VALUES($1,$2,$3)",
  [userId,email,await hashConsolePassword("an-independent-console-test-password-2026")]);
 await db.query("INSERT INTO mail_account_members(account_id,user_id,email,role) VALUES($1,$2,$3,'owner')",
  [accountId,userId,email]);
 return userId;
}
async function login(email:string,accountSlug:string){
 const password="an-independent-console-test-password-2026";
 const start=await req("/console/auth/login",{email,password,accountSlug});
 assert.equal(start.response.status,200);
 const enrollment=await req("/console/auth/mfa/enroll",{challenge:start.data.challenge});
 assert.equal(enrollment.response.status,200);
 const secret=enrollment.data.secret as string;
 const code=totpCode(secret,Math.floor(Date.now()/30000));
 const finish=await req("/console/auth/mfa/verify",{challenge:start.data.challenge,code});
 assert.equal(finish.response.status,200);
 const cookie=(finish.response.headers.get("set-cookie")||"").split(";")[0];
 assert.ok(cookie.startsWith("pm_dev_session="));
 return {cookie,secret};
}
async function csrf(cookie:string){
 const v=await req("/console/auth/csrf",undefined,cookie);
 assert.equal(v.response.status,200);return v.data.csrfToken as string;
}
test("recovery codes, protected invitations, events, audit and account isolation",async t=>{
 const db=new pg.Client({connectionString:process.env.DATABASE_URL!});
 await db.connect();t.after(async()=>db.end());
 const suffix=randomUUID().slice(0,8);
 const aId=randomUUID(),bId=randomUUID();
 const aSlug="recovery-a-"+suffix,bSlug="recovery-b-"+suffix;
 const aEmail="recovery-a-"+suffix+"@example.org";
 const bEmail="recovery-b-"+suffix+"@example.org";
 await db.query("INSERT INTO mail_accounts(id,slug,display_name,status) VALUES($1,$2,'A','approved'),($3,$4,'B','approved')",
  [aId,aSlug,bId,bSlug]);
 const aUser=await user(db,aId,aEmail);
 await user(db,bId,bEmail);
 const aProject=randomUUID(),bProject=randomUUID();
 for(const [id,accountId,slug] of [[aProject,aId,"mail-a-"+suffix],[bProject,bId,"mail-b-"+suffix]]){
  await db.query("INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id) VALUES($1,$2,'Test',$3,$4)",
   [id,slug,createHash("sha256").update(slug).digest("hex"),accountId]);
 }
 const child=await boot();t.after(()=>child.kill());
 const a=await login(aEmail,aSlug);
 const b=await login(bEmail,bSlug);
 const aCsrf=await csrf(a.cookie),bCsrf=await csrf(b.cookie);
 // New message/status journaling must never assert recipient inbox delivery.
 for(const [projectId,msgId] of [[aProject,randomUUID()],[bProject,randomUUID()]]){
  const digest=createHash("sha256").update(msgId).digest("hex");
  await db.query(`INSERT INTO mail_messages
   (id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template)
   VALUES($1,$2,$3,$4,$4,'a***@example.org','otp_code')`,
   [msgId,projectId,"idempotency-"+msgId,digest]);
  if(projectId===aProject)await db.query("UPDATE mail_messages SET status='ACCEPTED' WHERE id=$1",[msgId]);
 }
 const events=await req("/console/events",undefined,a.cookie);
 assert.equal(events.response.status,200);
 assert.ok(events.data.events.some((x:any)=>x.kind==="submitted"));
 assert.ok(events.data.events.some((x:any)=>x.kind==="queued"));
 const bEvents=await req("/console/events",undefined,b.cookie);
 assert.equal(bEvents.response.status,200);
 assert.ok(!bEvents.data.events.some((x:any)=>x.kind==="submitted"));
 // State-changing recovery generation requires matching Origin + session CSRF.
 const noCsrf=await req("/console/auth/recovery-codes",{totpCode:"000000"},a.cookie);
 assert.equal(noCsrf.response.status,403);
 const futureCode=totpCode(a.secret,Math.floor(Date.now()/30000)+1);
 const generated=await req("/console/auth/recovery-codes",{totpCode:futureCode},
   a.cookie,{"X-ProjectMail-CSRF":aCsrf});
 assert.equal(generated.response.status,200);
 assert.equal(generated.data.codes.length,10);
 const plaintext=generated.data.codes[0] as string;
 assert.match(plaintext,/^pmr_[0-9a-f]{40}$/);
 const saved=await db.query("SELECT code_hash FROM mail_console_recovery_codes WHERE user_id=$1",[aUser]);
 assert.equal(saved.rows.length,10);
 assert.ok(saved.rows.every(r=>r.code_hash!==plaintext));
 // A one-time code can log in once and revokes the user's old sessions.
 const begin=await req("/console/auth/login",{email:aEmail,
  accountSlug:aSlug,password:"an-independent-console-test-password-2026"});
 assert.equal(begin.response.status,200);
 const recovery=await req("/console/auth/mfa/recover",
  {challenge:begin.data.challenge,recoveryCode:plaintext});
 assert.equal(recovery.response.status,200);
 const a2=(recovery.response.headers.get("set-cookie")||"").split(";")[0];
 assert.equal((await req("/console/me",undefined,a.cookie)).response.status,401);
 assert.equal((await req("/console/me",undefined,a2)).response.status,200);
 const beginReplay=await req("/console/auth/login",{email:aEmail,
  accountSlug:aSlug,password:"an-independent-console-test-password-2026"});
 const replay=await req("/console/auth/mfa/recover",
  {challenge:beginReplay.data.challenge,recoveryCode:plaintext});
 assert.equal(replay.response.status,401);
 const invite=await req("/console/invitations",{email:aEmail,role:"developer"},
  b.cookie,{"X-ProjectMail-CSRF":bCsrf});
 assert.equal(invite.response.status,201);
 const token=invite.data.invitationToken as string;
 assert.match(token,/^pmi_[A-Za-z0-9_-]{43}$/);
 const a2Csrf=await csrf(a2);
 const invalid=await req("/console/invitations/accept",{token},a2,
  {"Origin":"https://malicious.example","X-ProjectMail-CSRF":a2Csrf});
 assert.equal(invalid.response.status,403);
 const accepted=await req("/console/invitations/accept",{token},a2,
  {"X-ProjectMail-CSRF":a2Csrf});
 assert.equal(accepted.response.status,200);
 const acceptedAgain=await req("/console/invitations/accept",{token},a2,
  {"X-ProjectMail-CSRF":a2Csrf});
 assert.equal(acceptedAgain.response.status,400);
 const grant=await db.query("SELECT role FROM mail_account_members WHERE account_id=$1 AND user_id=$2",[bId,aUser]);
 assert.equal(grant.rows[0].role,"developer");
 const auditB=await req("/console/audit",undefined,b.cookie);
 assert.equal(auditB.response.status,200);
 assert.ok(auditB.data.auditEvents.some((x:any)=>x.action==="invitation.created"));
 assert.ok(auditB.data.auditEvents.some((x:any)=>x.action==="invitation.accepted"));
 const auditA=await req("/console/audit",undefined,a2);
 assert.ok(!auditA.data.auditEvents.some((x:any)=>x.action==="invitation.created"));
});
