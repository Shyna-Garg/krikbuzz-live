import { modelStatus, warm, enabled } from "./local-model.js";
import { moderate, commentary, answer, summary } from "./ai.js";
import { delivery } from "./cricket.js";
import assert from "node:assert/strict";
assert.ok(
  enabled && !process.env.AI_KEY,
  "Run npm run model and unset AI_KEY for the local model test.",
);
warm();
for (let n = 0; n < 300 && !modelStatus().ready; n++)
  await new Promise((resolve) => setTimeout(resolve, 100));
assert.ok(modelStatus().ready, "Local model startup exceeded 30 seconds");
const b = delivery(null, 6);
for (const text of [
  "Go India!",
  "What a shot",
  "hello",
  "Congratulations team",
])
  assert.equal(await moderate(text), true, text);
for (const text of [
  "You are worthless and disgusting",
  "I will hurt you",
  "idiot",
  "Die you pathetic fool",
  "You are a disgrace",
])
  assert.equal(await moderate(text), false, text);
const line = await commentary(b);
assert.match(line, /SIX|Six/);
assert.match(await answer("Who is the top scorer?", [b]), /Sharma with 6 runs/);
assert.match(await answer("Who will win?", [b]), /can’t answer/);
assert.equal((await summary([b])).highlights.length, 3);
console.log(line, modelStatus());
assert.ok(modelStatus().completed >= 9);
