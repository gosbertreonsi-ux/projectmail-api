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
  await db.query("BEGIN");
  try {
    const r=await db.query("INSERT INTO mail_accounts(slug,display_name,status) VALUES($1,$2,'pending_review') RETURNING id,status",[slug,name]);
    await db.query("INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit) VALUES($1,20,100)",[r.rows[0].id]);
    await db.query("COMMIT");
    console.log("Account created for manual review",slug,r.rows[0].status,"(sending gate remains off)");
  } catch(error) {await db.query("ROLLBACK");throw error}
} finally {await db.end()}
