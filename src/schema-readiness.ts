import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type { Pool } from "pg";
export const schemaScripts = [
 "001_schema.sql","002_platform_foundation.sql","003_sender_authorization.sql",
 "004_console_auth.sql","005_console_mfa.sql","006_recovery_audit_events.sql",
 "007_account_limits_mta_feedback.sql","008_mta_events_and_abuse.sql",
 "009_durable_mta_journal.sql"
] as const;
export async function expectedSchema() {
 return Promise.all(schemaScripts.map(async script => ({
  script,checksum:createHash("sha256").update(await readFile(path.resolve("sql",script),"utf8")).digest("hex")
 })));
}
export function schemaMatches(expected:readonly {script:string;checksum:string}[],actual:readonly {script:string;checksum:string}[]):boolean {
 const checksums=new Map(actual.map(row=>[row.script,row.checksum]));
 return expected.length===actual.length && expected.length===checksums.size &&
  expected.every(row=>checksums.get(row.script)===row.checksum);
}
export async function checkSchema(pool:Pool):Promise<boolean> {
 const [expected,result]=await Promise.all([expectedSchema(),pool.query("SELECT script,checksum FROM mail_schema_migrations")]);
 return schemaMatches(expected,result.rows);
}
