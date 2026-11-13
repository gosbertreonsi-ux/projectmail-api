import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
const url=process.env.DATABASE_URL;
if(!url)throw new Error("DATABASE_URL is required");
const scripts=["001_schema.sql","002_platform_foundation.sql","003_sender_authorization.sql","004_console_auth.sql","005_console_mfa.sql","006_recovery_audit_events.sql","007_account_limits_mta_feedback.sql","008_mta_events_and_abuse.sql","009_durable_mta_journal.sql"];
const statements=await Promise.all(scripts.map(async file=>fs.readFile(path.resolve("sql",file),"utf8")));
const client=new pg.Client({connectionString:url});
await client.connect();
try {
 for(let i=0;i<scripts.length;i++){await client.query(statements[i]);console.log("Schema applied:",scripts[i]);}
 console.log("ProjectMail schema ready (additive and idempotent)");
}
finally{await client.end()}
