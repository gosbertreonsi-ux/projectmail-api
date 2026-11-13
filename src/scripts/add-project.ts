import "dotenv/config";
import pg from "pg";
import { freshId,randomProjectKey,keyHash } from "../security.js";
const slug=process.argv[2]?.trim().toLowerCase(),name=process.argv[3]?.trim();
if(!slug || !/^[a-z][a-z0-9-]{1,39}$/.test(slug)||!name||name.length>80) {
  console.error('Usage: npm run project:add -- eshop "E-Shop"');process.exit(1);
}
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required");
const accountSlug=(process.argv[4]||"projectmail-internal").trim().toLowerCase();
if(!/^[a-z][a-z0-9-]{1,39}$/.test(accountSlug))throw new Error("Invalid account slug");
const projectKey=randomProjectKey();
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try{
  const owner=await db.query("SELECT id,status FROM mail_accounts WHERE slug=$1",[accountSlug]);
  if(!owner.rows[0] || !["internal","approved"].includes(owner.rows[0].status))
    throw new Error("Account does not exist or is not approved");
  await db.query(`INSERT INTO mail_projects(id,slug,display_name,api_key_hash,account_id) VALUES($1,$2,$3,$4,$5)`,
    [freshId(),slug,name,keyHash(projectKey),owner.rows[0].id]);
  console.log(`PROJECT: ${slug}\nAPI KEY (save once, never commit): ${projectKey}`);
}catch(e){console.error("Could not create project; slug may exist");process.exitCode=1}
finally{await db.end()}
