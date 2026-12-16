import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { randomProjectKey,keyHash } from "../../src/security.ts";

const base="http://127.0.0.1:4068";
const dbUrl=process.env.DATABASE_URL;
if(!dbUrl || process.env.NODE_ENV==="production")throw Error("Disposable nonproduction PostgreSQL required");

test("real local SMTP submission, managed OTP verification, replay and queue cleanup", {timeout:35000}, async t=>{
 const messages:string[]=[];
 const sockets=new Set<Socket>();
 // Minimal loopback-only SMTP capture server: no forwarding, credentials or real inboxes.
 const smtp=createServer(socket=>{
  sockets.add(socket);socket.on("close",()=>sockets.delete(socket));socket.on("error",()=>{});
  socket.setEncoding("utf8");
  let buffer="",data=false,body:string[]=[];
  socket.write("220 localhost ESMTP test\r\n");
  socket.on("data",chunk=>{
   buffer+=chunk;
   for(;;){
    const end=buffer.indexOf("\r\n");if(end<0)break;
    const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
    if(data){
     if(line==="."){messages.push(body.join("\r\n"));data=false;body=[];socket.write("250 accepted\r\n");}
     else body.push(line);
    }else if(/^EHLO |^HELO /i.test(line))socket.write("250 localhost\r\n");
    else if(/^MAIL FROM:|^RCPT TO:|^RSET$|^NOOP$/i.test(line))socket.write("250 OK\r\n");
    else if(line==="DATA"){data=true;body=[];socket.write("354 End with dot\r\n");}
    else if(line==="QUIT"){socket.end("221 Bye\r\n");}
    else socket.write("502 Unsupported\r\n");
   }
  });
 });
 await new Promise<void>((resolve,reject)=>{smtp.once("error",reject);smtp.listen(0,"127.0.0.1",resolve)});
 t.after(async()=>{for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>smtp.close(()=>resolve()))});
 const addr=smtp.address();assert.ok(addr && typeof addr==="object");
 const db=new pg.Client({connectionString:dbUrl});await db.connect();t.after(()=>db.end());
 const suffix=randomUUID().slice(0,8),account=randomUUID(),project=randomUUID(),key=randomProjectKey();
 const email="smoke-"+suffix+"@example.org";
 await db.query("INSERT INTO mail_accounts(id,slug,display_name,status) VALUES($1,$2,'SMTP smoke','internal')",[account,"smoke-"+suffix]);
 await db.query("INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit) VALUES($1,20,100)",[account]);
 await db.query("INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id) VALUES($1,$2,'Smoke', $3,$4)",[project,"smoke-"+suffix,keyHash(key),account]);
 const child=spawn(process.execPath,["--import","tsx","src/server.ts"],{cwd:process.cwd(),env:{...process.env,
   NODE_ENV:"development",PORT:"4068",MAIL_DRIVER:"smtp",SMTP_HOST:"127.0.0.1",SMTP_PORT:String(addr.port),SMTP_SECURE:"false",
   PROJECTMAIL_ENABLE_CONSOLE_AUTH:"false",PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"false",PROJECTMAIL_MTA_EVENTS_ENABLED:"false",
   PROJECTMAIL_HOSTED_PILOT:"false",MAIL_FROM_EMAIL:"testmail@example.org"},stdio:"ignore"});
 t.after(()=>{child.kill()});
 async function until<T>(fn:()=>Promise<T|undefined>):Promise<T>{
  for(let i=0;i<120;i++){const value=await fn();if(value!==undefined)return value;await new Promise(r=>setTimeout(r,100))}
  throw Error("Timed out waiting for local SMTP smoke result");
 }
 await until(async()=>{if(child.exitCode!==null)throw Error("Smoke API exited");try{const r=await fetch(base+"/ready");return r.ok?true:undefined}catch{return undefined}});
 async function post(route:string,payload:object,idempotency?:string){
  const response=await fetch(base+route,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+key,...(idempotency?{"Idempotency-Key":idempotency}:{})},body:JSON.stringify(payload)});
  return {status:response.status,data:await response.json()};
 }
 const welcome=await post("/v1/messages",{to:email,template:"welcome",data:{appName:"Smoke"}},"welcome-"+suffix);
 assert.equal(welcome.status,202);
 const issue={email,appName:"Smoke",purpose:"email_verification"};
 const otp=await post("/v1/otp/issue",issue,"otp-smoke-"+suffix);assert.equal(otp.status,202);
 assert.ok(!("code" in otp.data));
 const captured=await until(async()=>messages.find(m=>m.includes(email)&&m.includes("verification code is ")));
 const code=captured.match(/verification code is (\d{8})/)?.[1];assert.ok(code,"OTP found in private test SMTP capture");
 const verification={email,challengeId:otp.data.challengeId,purpose:issue.purpose,code};
 assert.equal((await post("/v1/otp/verify",verification)).data.verified,true);
 assert.equal((await post("/v1/otp/verify",verification)).data.verified,false);
 const duplicate=await post("/v1/otp/issue",issue,"otp-smoke-"+suffix);
 assert.equal(duplicate.data.duplicate,true);assert.equal(duplicate.data.expiresInSeconds,0);
 const accepted=await until(async()=>{
  const r=await db.query("SELECT status,encrypted_payload,attempts FROM mail_messages WHERE project_id=$1",[project]);
  return r.rows.length===2&&r.rows.every(m=>m.status==="ACCEPTED")?r.rows:undefined;
 });
 assert.ok(accepted.every(m=>m.encrypted_payload===null&&m.attempts===1));
 assert.equal(messages.filter(m=>m.includes(email)).length,2);
});
