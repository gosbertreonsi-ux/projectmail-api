import "dotenv/config";
import pg from "pg";
import {normalizeSenderDomain,newDomainProof} from "../domain-verification.js";
const slug=(process.argv[2]||"").trim().toLowerCase();
const domain=normalizeSenderDomain(process.argv[3]||"");
if(!/^[a-z][a-z0-9-]{1,39}$/.test(slug))throw new Error("Usage: npm run domain:add -- ACCOUNT_SLUG domain.example");
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL required");
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
await client.connect();
try {
  const account=await client.query(
    "SELECT id FROM mail_accounts WHERE slug=$1 AND status IN ('approved','internal')",
    [slug]);
  if(!account.rows.length)throw new Error("Account not found or not approved");
  const proof=newDomainProof(domain);
  const inserted=await client.query(
    "INSERT INTO mail_sender_domains (account_id,domain,verification_token_hash) VALUES($1,$2,$3) ON CONFLICT (domain) DO NOTHING RETURNING id",
    [account.rows[0].id,domain,proof.tokenHash]);
  if(!inserted.rowCount)throw new Error("Domain already registered; ownership must be reviewed");
  console.log("Sender domain pending verification:",domain);
  console.log("Create this DNS TXT record. Token is shown once:");
  console.log("Name:",proof.recordName);
  console.log("Type: TXT");
  console.log("Value:",proof.txtValue);
  console.log("Run npm run domain:verify --",slug,domain,"after DNS has propagated.");
} finally {await client.end()}
