import "dotenv/config";
import pg from "pg";
import { hashConsolePassword, normalizeConsoleEmail, validateConsolePassword } from "../console-crypto.js";

const accountSlug=(process.argv[2]??"").trim().toLowerCase();
const email=normalizeConsoleEmail(process.argv[3]??"");
const role=process.argv[4]??"";
if(!/^[a-z][a-z0-9-]{1,39}$/.test(accountSlug) ||
   !["owner","admin","developer","billing","viewer"].includes(role))
  throw new Error("Usage: npm run console:user:add -- account-slug user@email.tld owner");
const password=process.env.CONSOLE_INITIAL_PASSWORD;
validateConsolePassword(password);
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required");
const digest=await hashConsolePassword(password);
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
await client.connect();
try {
  await client.query("BEGIN");
  const result=await client.query(`SELECT id FROM mail_accounts
    WHERE slug=$1 AND status IN ('approved','internal') FOR UPDATE`,[accountSlug]);
  if(!result.rows.length)throw new Error("Account is not approved");
  const accountId=result.rows[0].id as string;
  const exists=await client.query("SELECT id FROM mail_console_users WHERE email=$1",[email]);
  if(exists.rows.length)throw new Error("User already exists; use a separate password reset process");
  const user=await client.query(`INSERT INTO mail_console_users(email,password_hash)
    VALUES($1,$2) RETURNING id`,[email,digest]);
  const member=await client.query(`INSERT INTO mail_account_members(account_id,user_id,email,role)
    VALUES($1,$2,$3,$4) ON CONFLICT(account_id,email) DO UPDATE
    SET user_id=EXCLUDED.user_id
    WHERE mail_account_members.user_id IS NULL RETURNING id`,
    [accountId,user.rows[0].id,email,role]);
  if(!member.rows.length)throw new Error("Member already assigned; cannot replace membership");
  await client.query("COMMIT");
  console.log("Console user provisioned for account:",accountSlug,"role:",role);
} catch(e) {await client.query("ROLLBACK");throw e}
finally {await client.end()}
