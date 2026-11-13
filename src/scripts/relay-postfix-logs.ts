/**
 * LAB BRIDGE ONLY: consume an operator-owned trusted local Postfix syslog
 * stream on stdin. It does not ingest arbitrary inbound DSNs or FBL complaints.
 * For customer production: replace stdin with a durable journal/outbox and
 * implement authenticated RFC3464 DSN/FBL correlation before go-live.
 */
import "dotenv/config";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { PostfixLogCorrelator } from "../postfix-log-correlator.js";
import { mtaSignature } from "../mta-security.js";

if(process.env.PROJECTMAIL_POSTFIX_LOG_BRIDGE_ENABLED!=="true")
  throw Error("Postfix log bridge is disabled by default");
const agent=process.env.PROJECTMAIL_MTA_AGENT_ID||"";
const secret=process.env.PROJECTMAIL_MTA_SHARED_SECRET||"";
const address=process.env.PROJECTMAIL_MTA_INGEST_URL||"";
if(!/^[A-Za-z0-9_-]{3,40}$/.test(agent)||secret.length<32)
  throw Error("MTA agent ID and distinct 32+ character shared secret required");
const target=new URL(address);
if(target.pathname!=="/internal/mta/events"||target.search||target.hash||target.username||target.password)
  throw Error("MTA bridge accepts only /internal/mta/events without URL credentials");
if(target.protocol==="http:"&&!["api","localhost","127.0.0.1"].includes(target.hostname))
  throw Error("Plain HTTP allowed only on private Docker 'api' or loopback");
if(!["http:","https:"].includes(target.protocol))throw Error("Invalid event intake protocol");
const correlator=new PostfixLogCorrelator();
const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
let processed=0;
for await(const line of lines){
  const matched=correlator.parse(line);
  if(!matched)continue;
  const raw=Buffer.from(JSON.stringify({events:[matched.event]}));
  const timestamp=Math.floor(Date.now()/1000).toString();
  const nonce=randomBytes(32).toString("hex");
  const signature=mtaSignature(secret,timestamp,nonce,raw);
  const response=await fetch(target,{
    method:"POST",
    headers:{
      "Content-Type":"application/json",
      "X-PM-MTA-Agent":agent,
      "X-PM-MTA-Timestamp":timestamp,
      "X-PM-MTA-Nonce":nonce,
      "X-PM-MTA-Signature":signature
    },
    body:raw,signal:AbortSignal.timeout(10000)
  });
  if(!response.ok){
    // Stop the stream; do not silently discard events in an unavailable system.
    throw Error("MTA bridge intake unavailable: HTTP "+response.status);
  }
  processed++;
  if(processed%100===0)console.log("Signed MTA events accepted:",processed);
}
