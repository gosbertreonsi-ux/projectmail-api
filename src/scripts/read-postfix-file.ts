/**
 * Staging: read a dedicated append-only, operator-owned local Postfix log file.
 * Stores a cursor ONLY after the server durably acknowledges the evidence.
 * Filename/inode changes and truncation fail closed; operators must handle log
 * rotation using a durable shipper before production. Never read public input.
 */
import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseTrustedPostfixLine } from "../mta-evidence.js";
import { mtaSignature } from "../mta-security.js";

if(process.env.PROJECTMAIL_DURABLE_LOG_READER_ENABLED!=="true")
 throw Error("Durable log reader is disabled by default");
const input=process.env.PROJECTMAIL_MTA_LOG_FILE??"";
const checkpointFile=process.env.PROJECTMAIL_MTA_CHECKPOINT_FILE??"";
const agent=process.env.PROJECTMAIL_MTA_AGENT_ID||"";
const secret=process.env.PROJECTMAIL_MTA_SHARED_SECRET||"";
const target=new URL(process.env.PROJECTMAIL_MTA_INGEST_URL||"");
if(!input||!path.isAbsolute(input)||!checkpointFile||!path.isAbsolute(checkpointFile))
 throw Error("Both log and checkpoint paths must be absolute");
if(!/^[A-Za-z0-9_-]{3,40}$/.test(agent)||secret.length<32)throw Error("Invalid MTA agent configuration");
if(target.pathname!=="/internal/mta/logs"||target.search||target.hash||target.username||target.password)
 throw Error("Use only /internal/mta/logs without credentials/query");
if(!["http:","https:"].includes(target.protocol))throw Error("Invalid log intake URL");
if(target.protocol==="http:"&&!["api","127.0.0.1","localhost"].includes(target.hostname))
 throw Error("HTTP log intake must remain in Docker private network or loopback");
const fileStat=await fs.stat(input);
if(!fileStat.isFile())throw Error("MTA source must be a regular file");
const reader=await fs.open(input,"r");
type Cursor={version:1;sourceId:string;device:number;inode:number;offset:number};
let state:Cursor;
let newCursor=false;
try{
 const saved=JSON.parse(await fs.readFile(checkpointFile,"utf8")) as Cursor;
 if(saved.version!==1||!/^[A-Za-z0-9_-]{4,64}$/.test(saved.sourceId) ||
   !Number.isSafeInteger(saved.offset)||saved.offset<0 ||
   saved.inode!==fileStat.ino||saved.device!==fileStat.dev)
   throw Error("Source file changed; manual log rotation recovery required");
 state=saved;
}catch(e){
 if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;
 newCursor=true;
 state={version:1,sourceId:"log-"+randomBytes(20).toString("hex"),
  device:fileStat.dev,inode:fileStat.ino,offset:0};
}
async function saveCursor(cursor:Cursor):Promise<void>{
 const tmp=checkpointFile+"."+process.pid+".tmp";
 const fd=await fs.open(tmp,"w",0o600);
 try{
  await fd.writeFile(JSON.stringify(cursor));
  await fd.sync();
 }finally{await fd.close()}
 await fs.rename(tmp,checkpointFile);
 // fsync the containing directory when supported (Linux VPS).
 const dir=await fs.open(path.dirname(checkpointFile),"r");
 try{await dir.sync()}finally{await dir.close()}
}
// Persist source identity BEFORE attempting the first network delivery.
if(newCursor)await saveCursor(state);
async function sendEvidence(entry:NonNullable<ReturnType<typeof parseTrustedPostfixLine>>){
 const raw=Buffer.from(JSON.stringify({sourceId:state.sourceId,entries:[entry]}));
 const timestamp=String(Math.floor(Date.now()/1000));
 const nonce=randomBytes(32).toString("hex");
 const signature=mtaSignature(secret,timestamp,nonce,raw);
 const response=await fetch(target,{
  method:"POST",
  headers:{"Content-Type":"application/json","X-PM-MTA-Agent":agent,
   "X-PM-MTA-Timestamp":timestamp,"X-PM-MTA-Nonce":nonce,
   "X-PM-MTA-Signature":signature},
  body:raw,signal:AbortSignal.timeout(10000)
 });
 if(response.status!==202)throw Error("Journal did not ACK evidence: HTTP "+response.status);
 const ack=await response.json() as {durable?:boolean;inserted?:number;duplicates?:number};
 if(!ack.durable||Number(ack.inserted??0)+Number(ack.duplicates??0)!==1)
  throw Error("Invalid durable acknowledgement");
}
async function pump():Promise<void>{
 const info=await fs.stat(input);
 if(info.ino!==state.inode||info.dev!==state.device||info.size<state.offset)
  throw Error("Source file rotated/truncated: stop and reconcile before resuming");
 // Only process a whole newline-terminated line. No log text is sent to API.
 if(info.size===state.offset)return;
 const available=Math.min(info.size-state.offset,8193);
 const buf=Buffer.alloc(available);
 const {bytesRead}=await reader.read(buf,0,available,state.offset);
 if(!bytesRead)return;
 const end=buf.subarray(0,bytesRead).indexOf(10); // ASCII LF
 if(end<0){
  if(bytesRead>=8193)throw Error("Oversized log line: operator review required");
  return;
 }
 const line=buf.subarray(0,end).toString("utf8").replace(/\r$/,"");
 const evidence=parseTrustedPostfixLine(line,state.offset);
 if(evidence)await sendEvidence(evidence);
 const updated={...state,offset:state.offset+end+1};
 await saveCursor(updated);
 state=updated;
}
try{
 // Polling on a trusted local file is staging-only; producer must never delete
 // source log contents before this consumer has checkpointed them.
 while(true){
  await pump();
  await sleep(200);
 }
}finally{await reader.close()}
