import { modelStatus } from "./local-model.js";
import { moderate, commentary, answer, summary } from "./ai.js";
import { delivery } from "./cricket.js";
import assert from "node:assert/strict";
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
])
  assert.equal(await moderate(text), false, text);
const line = await commentary(b);
assert.match(line, /SIX|Six/);
assert.match(await answer("Who is the top scorer?", [b]), /Sharma with 6 runs/);
assert.match(await answer("Who will win?", [b]), /can’t answer/);
assert.equal((await summary([b])).highlights.length, 3);
console.log(line, modelStatus());
assert.ok(modelStatus().completed >= 9);
