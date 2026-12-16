import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
test("local Mailpit and PostgreSQL sample settings match published Compose ports", () => {
  const env = read(".env.example");
  const compose = read("compose.yaml");
  const smtpPort = env.match(/^SMTP_PORT=(\d+)$/m)?.[1];
  const dbPort = env.match(/^DATABASE_URL=postgresql:\/\/[^\n]+@localhost:(\d+)\/projectmail$/m)?.[1];
  assert.ok(smtpPort && dbPort);
  assert.ok(compose.includes(`127.0.0.1:${smtpPort}:1025`));
  assert.ok(compose.includes(`127.0.0.1:${dbPort}:5432`));
  assert.ok(compose.includes("127.0.0.1:8125:8025"));
});
