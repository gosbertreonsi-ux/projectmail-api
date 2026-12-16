import { Script } from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import {consolePage,consoleScript,consoleStyles} from "../src/console-ui.ts";
test("dashboard uses safe text insertion and no browser token storage",()=>{
  assert.ok(consolePage.includes('<script src="/console/app.js" defer>'));
  assert.ok(consolePage.includes('autocomplete="current-password"'));
  assert.ok(consoleStyles.includes(".hidden"));
  assert.ok(consoleScript.includes(".textContent="));
  assert.ok(!consoleScript.includes("innerHTML"));
  assert.ok(!consoleScript.includes("localStorage"));
  assert.ok(!consoleScript.includes("sessionStorage"));
});

test("dashboard browser script parses", () => {
  assert.doesNotThrow(() => new Script(consoleScript));
});

test("dashboard has message filters and clears one-time secrets on reset",()=>{
  assert.ok(consolePage.includes('id="historyProject"'));
  assert.ok(consolePage.includes('id="historyNext"'));
  assert.ok(consoleScript.includes("historyRequest++"));
  assert.ok(consoleScript.includes('"totpSecret","totpUri","recoveryOutput","invitationOutput"'));
});
