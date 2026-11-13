import "dotenv/config";
import pg from "pg";
const slug=(process.argv[2]||"").trim().toLowerCase();
const name=(process.argv[3]||"").trim();
if(!/^[a-z][a-z0-9-]{1,39}$/.test(slug) || !name || name.length>80)
  throw new Error('Usage: npm run account:add -- customer-slug "Customer Name"');
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL required");
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try {
  const r=await db.query("INSERT INTO mail_accounts(slug,display_name,status) VALUES($1,$2,'pending_review') RETURNING id,status",[slug,name]);
  console.log("Account created for manual review",slug,r.rows[0].status);
} finally {await db.end()}
