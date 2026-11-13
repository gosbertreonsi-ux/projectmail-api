import "dotenv/config";
import pg from "pg";
import { freshId,randomProjectKey,keyHash } from "../security.js";
const slug=process.argv[2]?.trim().toLowerCase(),name=process.argv[3]?.trim();
if(!slug || !/^[a-z][a-z0-9-]{1,39}$/.test(slug)||!name||name.length>80) {
  console.error('Usage: npm run project:add -- eshop "E-Shop"');process.exit(1);
}
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required");
const projectKey=randomProjectKey();
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try{
  await db.query(`INSERT INTO mail_projects(id,slug,display_name,api_key_hash) VALUES($1,$2,$3,$4)`,[freshId(),slug,name,keyHash(projectKey)]);
  console.log(`PROJECT: ${slug}\nAPI KEY (save once, never commit): ${projectKey}`);
}catch(e){console.error("Could not create project; slug may exist");process.exitCode=1}
finally{await db.end()}
