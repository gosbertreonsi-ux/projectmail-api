import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import pg from "pg";

const url=process.env.DATABASE_URL;
if(!url)throw new Error("DATABASE_URL is required");
const dbName=decodeURIComponent(new URL(url).pathname.slice(1));
if(!/^projectmail(?:[-_][a-z0-9_-]+)?$/i.test(dbName))
 throw new Error("Refusing migration: DATABASE_URL is not a dedicated ProjectMail database");
if(process.env.NODE_ENV==="production" && process.env.PROJECTMAIL_MIGRATION_APPROVED!=="true")
 throw new Error("Production migration requires PROJECTMAIL_MIGRATION_APPROVED=true in a trusted one-shot maintenance shell");
const scripts=[
 "001_schema.sql","002_platform_foundation.sql","003_sender_authorization.sql",
 "004_console_auth.sql","005_console_mfa.sql","006_recovery_audit_events.sql",
 "007_account_limits_mta_feedback.sql","008_mta_events_and_abuse.sql",
 "009_durable_mta_journal.sql"
];
const client=new pg.Client({connectionString:url});
await client.connect();
try {
 await client.query("SELECT pg_advisory_lock(19382477)");
 const actual=(await client.query("SELECT current_database() AS name")).rows[0]?.name;
 if(actual!==dbName)throw new Error("Actual PostgreSQL database differs from DATABASE_URL");
 await client.query(`CREATE TABLE IF NOT EXISTS mail_schema_migrations(
  script text PRIMARY KEY, checksum char(64) NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
 )`);
 for(const file of scripts){
  const source=await fs.readFile(path.resolve("sql",file),"utf8");
  const checksum=createHash("sha256").update(source).digest("hex");
  const previous=await client.query(
   "SELECT checksum FROM mail_schema_migrations WHERE script=$1",[file]);
  if(previous.rows[0]){
   if(previous.rows[0].checksum!==checksum)
    throw new Error("Migration SQL changed after application: "+file);
   console.log("Schema already verified:",file);
   continue;
  }
  // Existing scripts are idempotent and some contain their own BEGIN/COMMIT.
  // Apply one file at a time under an exclusive migration lock; never
  // run concurrently with an unrelated deployment or automatic API startup.
  await client.query(source);
  await client.query("INSERT INTO mail_schema_migrations(script,checksum) VALUES($1,$2)",
   [file,checksum]);
  console.log("Applied ProjectMail schema:",file);
 }
 console.log("ProjectMail schema version verified:",scripts.length);
}finally{
 try{await client.query("SELECT pg_advisory_unlock(19382477)")}catch{}
 await client.end();
}
