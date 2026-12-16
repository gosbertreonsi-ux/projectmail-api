import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { hashConsolePassword } from "../../src/console-crypto.ts";
import { totpCode } from "../../src/console-mfa.ts";
import { fingerprint, codeHash, requestHash } from "../../src/security.ts";

const base="http://127.0.0.1:4018";
const dbUrl=process.env.DATABASE_URL;
if(!dbUrl || process.env.NODE_ENV==="production")throw Error("Integration tests require disposable nonproduction PostgreSQL");
async function call(path:string,body?:object,cookie?:string,extra:Record<string,string>={}){
 const headers:Record<string,string>={};
 if(body!==undefined){headers["Content-Type"]="application/json";headers.Origin=base}
 Object.assign(headers,extra);
 if(cookie)headers.Cookie=cookie;
 const res=await fetch(base+path,{method:body===undefined?"GET":"POST",headers,
   body:body===undefined?undefined:JSON.stringify(body),redirect:"manual"});
 let data:any={};
 if(res.status!==204){try{data=await res.json()}catch{}}
 return {res,data};
}
async function launchServer(){
 const child=spawn(process.execPath,["--import","tsx","src/server.ts"],{
   cwd:process.cwd(),env:{...process.env,PORT:"4018",
     PROJECTMAIL_ENABLE_CONSOLE_AUTH:"true",
     CONSOLE_PUBLIC_ORIGIN:base,NODE_ENV:"development",SMTP_HOST:"127.0.0.1",SMTP_PORT:"9"},
   stdio:["ignore","pipe","pipe"]
 });
 let log="";
 child.stdout.on("data",(b:Buffer)=>{log+=b.toString().slice(0,1000)});
 child.stderr.on("data",(b:Buffer)=>{log+=b.toString().slice(0,1000)});
 for(let i=0;i<80;i++){
   if(child.exitCode!==null)throw Error("Server exited: "+log.slice(-900));
   try{const r=await fetch(base+"/health");if(r.ok)return child}catch{}
   await new Promise(resolve=>setTimeout(resolve,100));
 }
 child.kill();
 throw Error("Server did not start: "+log.slice(-900));
}
test("full console MFA/cookie/tenant isolation on disposable PostgreSQL",async t=>{
 const client=new pg.Client({connectionString:dbUrl});
 await client.connect();
 t.after(async()=>client.end());
 const account=await client.query("SELECT id FROM mail_accounts WHERE slug='projectmail-internal'");
 assert.equal(account.rows.length,1,"Migrations 001-005 must be run before integration tests");
 const internalId=account.rows[0].id as string;
 const suffix=randomUUID().slice(0,8);
 const email="owner-"+suffix+"@example.org";
 const accountSlug="test-customer-"+suffix;
 const externalId=randomUUID(),internalProjectId=randomUUID(),externalProjectId=randomUUID();
 const userId=randomUUID();
 const pass="integration-unique-long-password-2026";
 const hash=await hashConsolePassword(pass);
 await client.query("INSERT INTO mail_console_users(id,email,password_hash) VALUES($1,$2,$3)",[userId,email,hash]);
 await client.query("INSERT INTO mail_account_members(account_id,user_id,email,role) VALUES($1,$2,$3,'owner')",
   [internalId,userId,email]);
 await client.query("INSERT INTO mail_accounts(id,slug,display_name,status) VALUES($1,$2,'Other customer','approved')",
   [externalId,accountSlug]);
 await client.query("INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id) VALUES($1,$2,'Internal test app',$3,$4)",
   [internalProjectId,"internal-"+suffix,createHash("sha256").update("api-internal-"+suffix).digest("hex"),internalId]);
 await client.query("INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id) VALUES($1,$2,'External private app',$3,$4)",
   [externalProjectId,"external-"+suffix,createHash("sha256").update("api-external-"+suffix).digest("hex"),externalId]);
 const internalMessage=randomUUID(),externalMessage=randomUUID();
 for(const [id,pid] of [[internalMessage,internalProjectId],[externalMessage,externalProjectId]]){
   await client.query("INSERT INTO mail_messages(id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status) VALUES($1,$2,$3,$4,$5,'t***@example.org','welcome','FAILED')",[id,pid,id,"a".repeat(64),"b".repeat(64)]);
 }
 const child=await launchServer();
 t.after(()=>{child.kill()});
 const readiness=await fetch(base+"/ready");assert.equal(readiness.status,200);assert.deepEqual(await readiness.json(),{ready:true});
 const page=await fetch(base+"/console");
 assert.equal(page.status,200);
 assert.match(page.headers.get("content-security-policy")||"",/frame-ancestors 'none'/);
 assert.equal((await call("/console/me")).res.status,401);
 assert.equal((await call("/console/messages")).res.status,401);
 assert.equal((await call("/v1/messages")).res.status,401);
 const cross=await call("/console/auth/login",{
   email,password:pass,accountSlug:"projectmail-internal"},undefined,{"Origin":"https://evil.example"});
 assert.equal(cross.res.status,403);
 const passwordStage=await call("/console/auth/login",{email,password:pass,accountSlug:"projectmail-internal"});
 assert.equal(passwordStage.res.status,200);
 assert.equal(passwordStage.data.mfaRequired,true);
 assert.equal(passwordStage.data.enrollmentRequired,true);
 assert.ok(!passwordStage.data.token);
 const challenge=passwordStage.data.challenge;
 const enrolled=await call("/console/auth/mfa/enroll",{challenge});
 assert.equal(enrolled.res.status,200);
 const code=totpCode(enrolled.data.secret,Math.floor(Date.now()/30000));
 const wrong=code==="000000"?"111111":"000000";
 const invalid=await call("/console/auth/mfa/verify",{challenge,code:wrong});
 assert.equal(invalid.res.status,401);
 const verified=await call("/console/auth/mfa/verify",{challenge,code});
 assert.equal(verified.res.status,200);
 assert.equal(verified.data.authenticated,true);
 const setCookie=verified.res.headers.get("set-cookie")||"";
 assert.match(setCookie,/HttpOnly/);
 assert.match(setCookie,/SameSite=Strict/);
 assert.ok(!setCookie.includes("Domain="));
 const cookie=setCookie.split(";")[0];
 assert.ok(cookie.startsWith("pm_dev_session="));
 const replayChallenge=await call("/console/auth/mfa/verify",{challenge,code});
 assert.equal(replayChallenge.res.status,401);
 const current=await call("/console/me",undefined,cookie);
 assert.equal(current.res.status,200);
 assert.equal(current.data.user.email,email);
 const projects=await call("/console/projects",undefined,cookie);
 assert.equal(projects.res.status,200);
 assert.ok(projects.data.projects.some((p:any)=>p.id===internalProjectId));
 assert.ok(!projects.data.projects.some((p:any)=>p.id===externalProjectId));
 const domains=await call("/console/domains",undefined,cookie);
 assert.equal(domains.res.status,200);
 const stats=await call("/console/summary",undefined,cookie);
 assert.equal(stats.res.status,200);
 const history=await call("/console/messages?projectId="+internalProjectId+"&status=FAILED&limit=1",undefined,cookie);
 assert.equal(history.res.status,200);
 assert.equal(history.data.messages.length,1);
 assert.equal(history.data.messages[0].id,internalMessage);
 assert.equal(history.data.messages[0].recipient_mask,"t***@example.org");
 assert.ok(!("encrypted_payload" in history.data.messages[0]));
 assert.ok(!("recipient_hash" in history.data.messages[0]));
 assert.match(history.res.headers.get("cache-control")||"",/no-store/);
 const foreign=await call("/console/messages?projectId="+externalProjectId,undefined,cookie);
 assert.equal(foreign.res.status,200);assert.deepEqual(foreign.data.messages,[]);
 assert.equal((await call("/console/messages?limit=101",undefined,cookie)).res.status,400);
 const apiKey="pmk_"+randomUUID()+randomUUID();
 await client.query("UPDATE mail_projects SET api_key_hash=$1 WHERE id=$2",[createHash("sha256").update(apiKey).digest("hex"),internalProjectId]);
 const api=await call("/v1/messages?status=FAILED",undefined,undefined,{Authorization:"Bearer "+apiKey});
 assert.equal(api.res.status,200);assert.deepEqual(api.data.messages.map((m:any)=>m.id),[internalMessage]);
 assert.equal((await call("/v1/messages?projectId="+externalProjectId,undefined,undefined,{Authorization:"Bearer "+apiKey})).res.status,400);
 const auth={Authorization:"Bearer "+apiKey};
 const invalidAuth=await call("/v1/project",undefined,undefined,{Authorization:"Bearer short"});
 assert.equal(invalidAuth.res.status,401);assert.match(invalidAuth.res.headers.get("www-authenticate")||"",/Bearer/);
 const invalidTemplate=await call("/v1/messages",{to:email,template:"welcome",data:{}},undefined,{...auth,"Idempotency-Key":"bad-template-"+suffix});
 assert.equal(invalidTemplate.res.status,400);
 const malformed=await fetch(base+"/v1/messages",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:"{"});
 assert.equal(malformed.status,400);
 const large=await fetch(base+"/v1/messages",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:JSON.stringify({x:"x".repeat(21000)})});
 assert.equal(large.status,413);
 const otpEmail="otp-"+suffix+"@example.org",purpose="email_verification",challengeId=randomUUID(),otp="12345678";
 const pepper=process.env.OTP_PEPPER!,emailHash=fingerprint(pepper,otpEmail);
 await client.query("INSERT INTO mail_otp_challenges(id,project_id,email_hash,purpose,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '4 minutes')",[challengeId,internalProjectId,emailHash,purpose,codeHash(pepper,challengeId,emailHash,purpose,otp)]);
 const msgId=randomUUID(),idem="otp-fixture-"+suffix,appName="Test";
 await client.query("INSERT INTO mail_messages(id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status,challenge_id) VALUES($1,$2,$3,$4,$5,'o***@example.org','otp_code','ACCEPTED',$6)",[msgId,internalProjectId,idem,requestHash(pepper,{email:otpEmail,purpose,appName}),emailHash,challengeId]);
 const retry=await call("/v1/otp/issue",{email:otpEmail,purpose,appName},undefined,{...auth,"Idempotency-Key":idem});
 assert.equal(retry.res.status,202);assert.equal(retry.data.duplicate,true);assert.equal(retry.data.status,"ACCEPTED");
 assert.ok(retry.data.expiresInSeconds>0&&retry.data.expiresInSeconds<=240);
 const wrongOtp=await call("/v1/otp/verify",{challengeId,email:otpEmail,purpose,code:"00000000"},undefined,auth);
 assert.equal(wrongOtp.res.status,400);assert.equal(wrongOtp.data.verified,false);
 const validOtp=await call("/v1/otp/verify",{challengeId,email:otpEmail,purpose,code:otp},undefined,auth);
 assert.equal(validOtp.res.status,200);assert.equal(validOtp.data.verified,true);
 const replayOtp=await call("/v1/otp/verify",{challengeId,email:otpEmail,purpose,code:otp},undefined,auth);
 assert.equal(replayOtp.res.status,400);assert.equal(replayOtp.data.verified,false);
 const consumedRetry=await call("/v1/otp/issue",{email:otpEmail,purpose,appName},undefined,{...auth,"Idempotency-Key":idem});
 assert.equal(consumedRetry.data.expiresInSeconds,0);
 const expiredMessage=randomUUID(),expiredChallenge=randomUUID();
 await client.query("INSERT INTO mail_otp_challenges(id,project_id,email_hash,purpose,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()-interval '1 minute')",[expiredChallenge,internalProjectId,emailHash,purpose,"a".repeat(64)]);
 await client.query("INSERT INTO mail_messages(id,project_id,idempotency_key,request_digest,recipient_hash,recipient_mask,template,status,challenge_id,encrypted_payload) VALUES($1,$2,$3,$4,$5,'o***@example.org','otp_code','QUEUED',$6,'must-be-deleted')",[expiredMessage,internalProjectId,expiredMessage,"a".repeat(64),emailHash,expiredChallenge]);
 let recovered:any;
 for(let i=0;i<40;i++){
  recovered=(await client.query("SELECT status,attempts,encrypted_payload FROM mail_messages WHERE id=$1",[expiredMessage])).rows[0];
  if(recovered.status==="FAILED")break;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.deepEqual(recovered,{status:"FAILED",attempts:0,encrypted_payload:null});
 const badLogout=await call("/console/auth/logout",{},cookie);
 assert.equal(badLogout.res.status,403);
 const csrf=await call("/console/auth/csrf",undefined,cookie);
 assert.equal(csrf.res.status,200);
 assert.match(csrf.data.csrfToken,/^[0-9a-f]{64}$/);
 const logout=await call("/console/auth/logout",{},cookie,{"X-ProjectMail-CSRF":csrf.data.csrfToken});
 assert.equal(logout.res.status,204);
 assert.equal((await call("/console/me",undefined,cookie)).res.status,401);
 const another=await call("/console/auth/login",{email,password:pass,accountSlug:"projectmail-internal"});
 assert.equal(another.res.status,200);
 const reuse=await call("/console/auth/mfa/verify",{challenge:another.data.challenge,code});
 assert.equal(reuse.res.status,401,"Previously accepted TOTP counter must be replay-protected");
 const loginNew=await call("/console/auth/login",{email,password:pass,accountSlug:"projectmail-internal"});
 assert.equal(loginNew.res.status,200);
 const nextCode=totpCode(enrolled.data.secret,Math.floor(Date.now()/30000)+1);
 // Avoid requiring a wall-clock wait by accepting the next (within drift) TOTP counter.
 const session2=await call("/console/auth/mfa/verify",{challenge:loginNew.data.challenge,code:nextCode});
 assert.equal(session2.res.status,200);
 const cookie2=(session2.res.headers.get("set-cookie")||"").split(";")[0];
 await client.query("UPDATE mail_accounts SET status='suspended' WHERE id=$1",[internalId]);
 assert.equal((await call("/console/me",undefined,cookie2)).res.status,401,"Suspension must revoke access immediately");
 await client.query("UPDATE mail_accounts SET status='internal' WHERE id=$1",[internalId]);
});
