import "dotenv/config";
import pg from "pg";
import {normalizeSenderDomain,hasVerifiedDnsProof} from "../domain-verification.js";
const slug=(process.argv[2]||"").trim().toLowerCase();
const domain=normalizeSenderDomain(process.argv[3]||"");
if(!/^[a-z][a-z0-9-]{1,39}$/.test(slug))throw new Error("Usage: npm run domain:verify -- ACCOUNT_SLUG domain.example");
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL required");
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try{
  const found=await db.query(
    "SELECT d.id,d.verification_token_hash,d.status FROM mail_sender_domains d JOIN mail_accounts a ON a.id=d.account_id WHERE a.slug=$1 AND a.status IN ('approved','internal') AND d.domain=$2",
    [slug,domain]);
  if(!found.rows.length)throw new Error("No approved-account domain registration found");
  if(found.rows[0].status==="verified"){
    console.log("Domain previously verified:",domain);process.exitCode=0;
  } else if(found.rows[0].status==="suspended"){
    throw new Error("Domain suspended; operator review required");
  } else {
    const verified=await hasVerifiedDnsProof(domain,found.rows[0].verification_token_hash);
    if(!verified)throw new Error("DNS ownership proof not found or not matching; domain remains pending");
    await db.query(
      "UPDATE mail_sender_domains SET status='verified',verified_at=now() WHERE id=$1 AND status='pending'",
      [found.rows[0].id]);
    console.log("Domain verified:",domain);
  }
}finally{await db.end()}
