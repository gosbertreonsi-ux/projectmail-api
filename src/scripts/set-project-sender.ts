import "dotenv/config";
import pg from "pg";
import {z} from "zod";
import {normalizeSenderDomain} from "../domain-verification.js";

const slug=(process.argv[2]||"").trim().toLowerCase();
const email=z.email().max(254).parse((process.argv[3]||"").trim().toLowerCase());
if(!/^[a-z][a-z0-9-]{1,39}$/.test(slug))
  throw new Error("Usage: npm run sender:set -- project-slug verified@sender.domain");
const domain=normalizeSenderDomain(email.split("@").at(-1)??"");
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL required");
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try {
  await db.query("BEGIN");
  const r=await db.query(`SELECT p.id,p.account_id,a.status FROM mail_projects p
    JOIN mail_accounts a ON a.id=p.account_id
    WHERE p.slug=$1 AND p.active=true FOR UPDATE OF p`,[slug]);
  if(!r.rows[0] || !["internal","approved"].includes(r.rows[0].status))
    throw new Error("Project not found or account not approved");
  const verified=await db.query(`SELECT 1 FROM mail_sender_domains
    WHERE account_id=$1 AND domain=$2 AND status='verified'`,[r.rows[0].account_id,domain]);
  if(!verified.rows.length)throw new Error("Sender domain is not verified for project owner");
  await db.query("UPDATE mail_projects SET sender_email=$1 WHERE id=$2",[email,r.rows[0].id]);
  await db.query("COMMIT");
  console.log("Project sender set:",slug,email);
} catch(e) {await db.query("ROLLBACK");throw e}
finally {await db.end()}
