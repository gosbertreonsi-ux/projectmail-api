/** Trusted database-operator only; no public account management endpoint. */
import "dotenv/config";
import pg from "pg";

if(process.env.PROJECTMAIL_OPERATOR_CHANGE_ENABLED!=="true")
  throw Error("Operator changes disabled: explicit PROJECTMAIL_OPERATOR_CHANGE_ENABLED=true required");
const slug=(process.argv[2]??"").trim().toLowerCase();
const command=(process.argv[3]??"").trim();
if(!/^[a-z][a-z0-9-]{1,39}$/.test(slug) || !["pause","resume","limits"].includes(command))
  throw Error("Usage: npm run account:policy -- ACCOUNT_SLUG pause|resume|limits [HOURLY DAILY]");
const hourly=Number(process.argv[4]);
const daily=Number(process.argv[5]);
if(command==="limits" && (!Number.isSafeInteger(hourly)||hourly<1||hourly>10000||
  !Number.isSafeInteger(daily)||daily<1||daily>100000))
  throw Error("Limits must be positive integers: 1..10000 hourly, 1..100000 daily");
if(slug==="projectmail-internal" && process.env.PROJECTMAIL_INTERNAL_POLICY_APPROVED!=="true")
  throw Error("Changing the internal application's sending policy requires a separate operator approval");
if(!process.env.DATABASE_URL)throw Error("Dedicated ProjectMail DATABASE_URL required");
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try{
  await db.query("BEGIN");
  const a=await db.query("SELECT id FROM mail_accounts WHERE slug=$1 FOR UPDATE",[slug]);
  if(!a.rows.length)throw Error("Unknown ProjectMail account");
  const accountId=a.rows[0].id as string;
  await db.query(`INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit)
    VALUES($1,20,100) ON CONFLICT(account_id) DO NOTHING`,[accountId]);
  if(command==="limits"){
    await db.query(`UPDATE mail_account_sending_policies SET
      hourly_limit=$2,daily_limit=$3,updated_at=now() WHERE account_id=$1`,[accountId,hourly,daily]);
  }else{
    await db.query(`UPDATE mail_account_sending_policies SET
      paused=$2,updated_at=now() WHERE account_id=$1`,[accountId,command==="pause"]);
  }
  await db.query(`INSERT INTO mail_audit_events(account_id,action,actor_reference)
    VALUES($1,$2,'trusted_operator_cli')`,[accountId,"account.policy."+command]);
  await db.query("COMMIT");
  console.log("Account policy changed:",slug,command);
}catch(error){
  await db.query("ROLLBACK");throw error;
}finally{await db.end()}
