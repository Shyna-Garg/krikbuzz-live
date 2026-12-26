import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { delivery } from "./cricket.js";
test(
  "cold start preserves legacy history and restores elapsed slots",
  { timeout: 15000 },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/resume-");
    const db = new DatabaseSync(dir + "/live.sqlite");
    db.exec(
      "CREATE TABLE balls(seq INTEGER PRIMARY KEY,innings INTEGER,data TEXT)",
    );
    const first = delivery(null, 4, Date.now() - 2700 * 150 - 300);
    db.prepare("INSERT INTO balls VALUES(1,1,?)").run(JSON.stringify(first));
    db.close();
    const child = spawn(process.execPath, ["server.js"], {
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: "0",
        DATA_DIR: dir,
        LOCAL_AI: "off",
        AI_KEY: "",
        REDIS_URL: "",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => child.kill());
    const [out] = await once(child.stdout, "data");
    const port = out.toString().trim().split(" ").at(-1);
    const { balls } = await (
      await fetch(
        "http://127.0.0.1:" + port + "/api/matches/demo/balls?since=0",
      )
    ).json();
    assert.deepEqual(balls[0], first);
    assert.ok(balls.length >= 151);
    for (let i = 1; i <= 150; i++) {
      assert.equal(balls[i].seq, i + 1);
      assert.equal(balls[i].ts, first.ts + 2700 * i);
    }
  },
);
