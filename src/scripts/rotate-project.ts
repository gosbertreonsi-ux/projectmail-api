/** Run from a trusted shell against only the dedicated mail database. */
import "dotenv/config";
import pg from "pg";
import { randomProjectKey, keyHash } from "../security.js";
const slug=process.argv[2]?.trim().toLowerCase();
if(!slug||!/^[a-z][a-z0-9-]{1,39}$/.test(slug)) {
  console.error("Usage: npm run project:rotate -- eshop");process.exit(1);
}
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required");
const key=randomProjectKey();
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try{
  const r=await db.query("UPDATE mail_projects SET api_key_hash=$1 WHERE slug=$2 RETURNING slug",[keyHash(key),slug]);
  if(r.rowCount!==1)throw new Error("Unknown project");
  console.log(`ROTATED: ${slug}\nNEW API KEY (save privately; previous key is invalid): ${key}`);
}catch(e){console.error("Key rotation failed; no new key printed");process.exitCode=1}
finally{await db.end()}
