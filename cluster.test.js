import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { RedisMemoryServer } from "redis-memory-server";
import { validSubscription } from "./push.js";
test("push only targets recognized HTTPS providers", () => {
  const keys = {
    auth: Buffer.alloc(16).toString("base64url"),
    p256dh: Buffer.alloc(65).toString("base64url"),
  };
  for (const endpoint of [
    "https://127.0.0.1/",
    "https://fcm.googleapis.com.example.org",
    "http://fcm.googleapis.com",
  ])
    assert.equal(validSubscription({ endpoint, keys }), false);
  assert.ok(
    validSubscription({ endpoint: "https://fcm.googleapis.com/example", keys }),
  );
});
test(
  "Redis relays the same deliveries to two instances",
  { timeout: 30000 },
  async (t) => {
    const redis = await RedisMemoryServer.create();
    const children = [];
    t.after(async () => {
      for (const p of children) p.kill();
      await redis.stop();
    });
    const env = {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      LOCAL_AI: "off",
      AI_KEY: "",
      DATA_DIR: mkdtempSync(tmpdir() + "/cluster-"),
      REDIS_URL: "redis://127.0.0.1:" + (await redis.getPort()),
    };
    async function launch(file) {
      const child = spawn(process.execPath, [file], {
        env,
        stdio: ["ignore", "pipe", "inherit"],
      });
      children.push(child);
      const [out] = await once(child.stdout, "data");
      return "127.0.0.1:" + out.toString().trim().split(" ").at(-1);
    }
    const primary = await launch("server.js");
    env.PRIMARY_URL = "http://" + primary;
    const secondary = await launch("gateway.js");
    const { matches } = await (
      await fetch("http://" + secondary + "/api/matches")
    ).json();
    const seq = matches[0].seq;
    function listen(host) {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(
          "ws://" + host + "/ws?matchId=demo&since=" + (seq - 2),
        );
        const balls = [];
        ws.onerror = reject;
        ws.onmessage = (e) => {
          const b = JSON.parse(e.data);
          if (b.type !== "ball") return;
          balls.push({ seq: b.seq, lag: Date.now() - b.ts });
          if (balls.length === 5) {
            ws.close();
            resolve(balls);
          }
        };
      });
    }
    const fans = await Promise.all(
      Array.from({ length: 50 }, (_, i) => listen(i % 2 ? primary : secondary)),
    );
    for (const f of fans)
      assert.deepEqual(
        f.map((x) => x.seq),
        [-1, 0, 1, 2, 3].map((x) => seq + x),
      );
    const max = Math.max(...fans.flatMap((f) => f.slice(2).map((b) => b.lag)));
    t.diagnostic(
      "Two gateways, 50 clients, 150 live messages, max " + max + " ms",
    );
    assert.ok(max < 1000);
  },
);
