import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { delivery, points, stats } from "./cricket.js";
import { answer } from "./ai.js";
test("extras, legal balls, wickets and overs", () => {
  const balls = [];
  for (const event of ["wd", "nb", 1, 2, 0, "W", 6, 4])
    balls.push(delivery(balls.at(-1), event));
  const b = balls.at(-1);
  assert.deepEqual(
    [b.overs, b.total, b.wickets, b.rate, b.complete],
    ["1.0", 15, 1, 15, true],
  );
  assert.equal(stats(balls)[0].runs, 10);
  assert.equal(delivery(b, "wd").overRuns, 1);
});
test("scoring boundaries", () =>
  assert.deepEqual(
    [0, 5, 6, 10, 11].map((n) => points(n, "0-5")),
    [10, 10, 3, 3, 0],
  ));
test("chase and looping sequence", () => {
  let b;
  for (let i = 0; i < 120; i++) b = delivery(b, 0);
  b = delivery(b, "wd");
  assert.equal(b.end, true);
  assert.equal(b.target, 1);
  assert.equal(delivery(b, 1).innings, 3);
});
test("grounded answer", async () => {
  const balls = [delivery(null, 6)];
  assert.match(
    await answer("Who is the top scorer?", balls),
    /Sharma with 6 runs/,
  );
});
test("HTTP contracts, fan-out and reconnect", { timeout: 20000 }, async (t) => {
  const dir = mkdtempSync(tmpdir() + "/krik-");
  const child = spawn(process.execPath, ["server.js"], {
    env: {
      ...process.env,
      PORT: "0",
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      AI_KEY: "",
      LOCAL_AI: "off",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill());
  const [out] = await once(child.stdout, "data");
  const host = "127.0.0.1:" + out.toString().trim().split(" ").at(-1);
  const base = "http://" + host + "/api/",
    match = "matches/demo/";
  let token = "";
  async function call(path, body, status = 200) {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
    });
    const data = await res.json();
    assert.equal(
      res.status,
      status,
      path + " " + JSON.stringify(data).slice(0, 80),
    );
    return data;
  }
  assert.deepEqual(await call("health"), { status: "ok" });
  assert.equal((await call("matches")).matches[0].id, "demo");
  await call(match + "simulate", {}, 401);
  const creds = {
    name: "Test",
    email: "test@example.org",
    password: "test-pass-123",
    role: "admin",
  };
  const signup = await call("auth/signup", creds);
  assert.equal(signup.user.role, "fan");
  token = (await call("auth/login", creds)).token;
  await call(match + "simulate", {}, 403);
  await call(match + "chat", { text: "you idiot" }, 422);
  for (let i = 0; i < 5; i++) await call(match + "chat", { text: "Go India!" });
  await call(match + "chat", { text: "More" }, 429);
  assert.match(
    (await call(match + "ask", { question: "Weather tomorrow?" })).answer,
    /can’t answer/,
  );
  const db = new DatabaseSync(dir + "/live.sqlite");
  db.exec("UPDATE users SET role='admin'");
  const b = (await call(match + "balls?since=45")).balls.at(-1);
  const pick = {
    innings: b.innings + Number(b.end),
    over: b.end ? 1 : b.over + 1,
    bucket: "6-10",
  };
  await call(match + "predictions", { ...pick, over: b.over }, 409);
  await call(match + "predictions", pick);
  await call(match + "predictions", pick, 409);
  let latest = b;
  while (
    latest.innings < pick.innings ||
    (latest.innings === pick.innings && latest.over < pick.over && !latest.end)
  )
    latest = await call(match + "simulate", {});
  await call(match + "predictions", pick, 409);
  if (latest.over === pick.over) {
    while (!latest.complete && !latest.end)
      latest = await call(match + "simulate", {});
    assert.equal(
      (await call(match + "leaderboard")).leaderboard[0].points,
      points(latest.overRuns, pick.bucket),
    );
  }
  function stream(since, count) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(
        "ws://" + host + "/ws?matchId=demo&since=" + since,
      );
      const seen = [];
      ws.onerror = reject;
      ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.type !== "ball") return;
        seen.push({ seq: m.seq, delay: Date.now() - m.ts });
        if (seen.length === count) {
          ws.close();
          resolve(seen);
        }
      };
    });
  }
  const fans = await Promise.all(
    Array.from({ length: 50 }, () => stream(latest.seq, 3)),
  );
  for (const f of fans)
    assert.deepEqual(
      f.map((m) => m.seq),
      [1, 2, 3].map((n) => latest.seq + n),
    );
  const max = Math.max(...fans.flat().map((m) => m.delay));
  t.diagnostic("150 local deliveries, max latency " + max + " ms");
  assert.ok(max < 1000);
  const replay = await stream(latest.seq + 1, 3);
  assert.deepEqual(
    replay.map((m) => m.seq),
    [2, 3, 4].map((n) => latest.seq + n),
  );
  assert.deepEqual(
    (await call(match + "balls?since=" + (latest.seq + 1))).balls
      .slice(0, 3)
      .map((m) => m.seq),
    replay.map((m) => m.seq),
  );
  db.close();
});
test("model choices cannot inject stats, moderation fails closed", async (t) => {
  const prev = process.env.AI_KEY;
  process.env.AI_KEY = "mock";
  t.after(() => {
    if (prev === undefined) delete process.env.AI_KEY;
    else process.env.AI_KEY = prev;
  });
  const { commentary, moderate, summary } = await import("./ai.js");
  const b = delivery(null, 4);
  let output = "999 fake runs";
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: output } }] }),
  }));
  assert.doesNotMatch(await commentary(b), /999/);
  assert.match(await answer("Who will win?", [b]), /can’t answer/);
  assert.equal(await moderate("Hello"), null);
  output = "block";
  assert.equal(await moderate("Hello"), false);
  output = "top";
  assert.match(await answer("Which batter leads?", [b]), /4 runs/);
  assert.equal((await summary([b])).highlights.length, 3);
});
test("compact snapshots retain every field and support older databases", async () => {
  const { pack, unpack } = await import("./storage.js");
  let b;
  for (const event of [0, 1, 2, 3, 4, 6, "wd", "nb", "W"]) {
    b = delivery(b, event);
    b.commentary = "A recorded line.";
    const legacy = JSON.stringify(b);
    assert.deepEqual(unpack(legacy), b);
    assert.deepEqual(unpack(pack(b)), b);
    assert.ok(pack(b).length < legacy.length * 0.6);
  }
});
