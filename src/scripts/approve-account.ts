import "dotenv/config";
import pg from "pg";
const slug=(process.argv[2]||"").trim().toLowerCase();
if(!/^[a-z][a-z0-9-]{1,39}$/.test(slug) || slug==="projectmail-internal")
  throw new Error("Usage: npm run account:approve -- customer-slug");
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL required");
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try {
  const r=await db.query(`UPDATE mail_accounts SET status='approved',approved_at=now()
    WHERE slug=$1 AND status='pending_review' RETURNING id`,[slug]);
  if(!r.rows[0])throw new Error("No pending customer account by that slug");
  console.log("Account approved for project provisioning:",slug);
  console.log("External email sending remains disabled unless independently enabled by operator.");
} finally {await db.end()}
