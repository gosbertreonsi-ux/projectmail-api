import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
const url=process.env.DATABASE_URL;
if(!url)throw new Error("DATABASE_URL is required");
const sql=await fs.readFile(path.resolve("sql/001_schema.sql"),"utf8");
const client=new pg.Client({connectionString:url});
await client.connect();
try {await client.query(sql);console.log("ProjectMail schema ready (idempotent)");}
finally{await client.end()}
