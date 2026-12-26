import { pack, unpack } from "./storage.js";
import { notifications } from "./push.js";
import { warm, modelStatus } from "./local-model.js";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { randomBytes, scrypt, createHash, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { WebSocketServer } from "ws";
import { delivery, points, buckets, stats } from "./cricket.js";
import { answer, moderate, lines, commentary, summary } from "./ai.js";

warm();
const dir = process.env.DATA_DIR || "data";
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(dir + "/live.sqlite");
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA journal_size_limit=4194304;
CREATE TABLE IF NOT EXISTS recaps(innings INTEGER PRIMARY KEY,data TEXT);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,name TEXT,salt TEXT,hash TEXT,role TEXT);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY,innings INTEGER,data TEXT);
CREATE INDEX IF NOT EXISTS by_innings ON balls(innings,seq);
CREATE TABLE IF NOT EXISTS picks(uid INTEGER,innings INTEGER,ov INTEGER,bucket TEXT,points INTEGER,PRIMARY KEY(uid,innings,ov));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,uid INTEGER,text TEXT,ts INTEGER);
CREATE INDEX IF NOT EXISTS by_user ON chat(uid,ts);`);
const push = notifications(db);
const sql = (s) => db.prepare(s);
const history = (seq, until) =>
  sql(
    "SELECT seq,data FROM balls WHERE seq>? AND seq<=? ORDER BY seq LIMIT 128",
  ).all(seq, until);
let last = unpack(
  sql("SELECT data FROM balls ORDER BY seq DESC LIMIT 1").get()?.data || "null",
);
const current = () =>
  sql("SELECT data FROM balls WHERE innings=? ORDER BY seq")
    .all(last.innings)
    .map((r) => unpack(r.data));
const board = () =>
  sql(
    "SELECT users.id,name,sum(points) points FROM picks JOIN users ON users.id=uid WHERE points IS NOT NULL GROUP BY uid ORDER BY points DESC,uid LIMIT 100",
  ).all();
const messages = () =>
  sql(
    "SELECT chat.id,name,text,ts FROM chat JOIN users ON users.id=uid ORDER BY chat.id DESC LIMIT 60",
  )
    .all()
    .reverse();
const hub = new WebSocketServer({ noServer: true, maxPayload: 1024 });
function send(ws, data) {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > 8e6) return ws.close(1013);
  ws.send(data);
}
let publisher;
if (process.env.REDIS_URL) {
  const { createClient } = await import("redis");
  publisher = createClient({
    url: process.env.REDIS_URL,
    disableOfflineQueue: true,
  });
  publisher.on("error", (e) => console.error(e.message));
  publisher.connect().catch(console.error);
}
function broadcast(obj) {
  const data = JSON.stringify(obj);
  if (publisher?.isReady)
    publisher.publish("krikbuzz:demo", data).catch(console.error);
  let slot = 0;
  for (const ws of hub.clients) {
    if (ws.replaying && obj.type === "ball") continue;
    // Spread a burst over at most 100 ms without allowing a later event to overtake a ball.
    if (ws.queue) {
      ws.queue.push(data);
      continue;
    }
    const delay = obj.type === "ball" ? Math.min(100, slot++ * 2) : 0;
    if (!delay) {
      send(ws, data);
      continue;
    }
    ws.queue = [data];
    setTimeout(() => {
      const messages = ws.queue;
      ws.queue = null;
      for (const payload of messages) send(ws, payload);
    }, delay).unref();
  }
  if (obj.type === "ball") {
    // Acknowledge the ordered stream with standard control frames.
    // Only retry when a pong for this delivery is still outstanding.
    const tag = String(obj.seq);
    const peers = Array.from(hub.clients).filter((ws) => !ws.replaying);
    for (const ws of peers) ws.pendingTag = tag;
    for (const ms of [140, 320, 420, 520]) {
      setTimeout(() => {
        for (const ws of peers)
          if (
            ws.readyState === 1 &&
            ws.pendingTag === tag &&
            !ws.bufferedAmount
          )
            ws.ping(tag);
      }, ms).unref();
    }
  }
}
const events = [
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  2,
  2,
  3,
  4,
  4,
  6,
  "W",
  "wd",
  "nb",
];
// Empty stadium: generate a reusable, grounded sentence for each event.
// With viewers present, ask the model for each delivery individually.
const idleLines = new Map();
async function liveLine(b) {
  if (hub.clients.size || publisher) return commentary(b);
  const key = b.event;
  if (!idleLines.has(key)) {
    const text = await commentary({ ...b, bowler: "BOWLER", batter: "BATTER" });
    if (text.includes("BOWLER") && text.includes("BATTER"))
      idleLines.set(key, text);
  }
  return (
    idleLines
      .get(key)
      ?.replaceAll("BOWLER", b.bowler)
      .replaceAll("BATTER", b.batter) || b.commentary
  );
}
function tick(seedTime, batch = false) {
  const b = delivery(
    last,
    events[Math.floor(Math.random() * events.length)],
    seedTime,
  );
  b.commentary = lines(b)[0];
  if (!batch) db.exec("BEGIN IMMEDIATE");
  try {
    sql("INSERT INTO balls VALUES(?,?,?)").run(b.seq, b.innings, pack(b));
    if (b.complete || b.end) {
      for (const p of sql(
        "SELECT uid,bucket FROM picks WHERE innings=? AND ov=?",
      ).all(b.innings, b.over))
        sql("UPDATE picks SET points=? WHERE uid=? AND innings=? AND ov=?").run(
          points(b.overRuns, p.bucket),
          p.uid,
          b.innings,
          b.over,
        );
      if (b.end)
        sql("DELETE FROM picks WHERE innings=? AND ov>?").run(
          b.innings,
          b.over,
        );
    }
    if (!batch) db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  last = b;
  if (seedTime) return;
  broadcast(b);
  if (b.wicket) setImmediate(() => push.wicket(b).catch(console.error));
  if (b.end)
    summary(current())
      .then((recap) => {
        sql("INSERT OR REPLACE INTO recaps VALUES(?,?)").run(
          b.innings,
          JSON.stringify(recap),
        );
        broadcast({ type: "summary", recap });
      })
      .catch(console.error);
  if (b.complete || b.end)
    broadcast({ type: "leaderboard", leaderboard: board() });
  liveLine(b)
    .then((line) => {
      if (line === b.commentary) return;
      b.commentary = line;
      sql("UPDATE balls SET data=? WHERE seq=?").run(pack(b), b.seq);
      broadcast({ type: "commentary", seq: b.seq, commentary: line });
    })
    .catch(console.error);
}
if (!last) for (let i = 48; i > 0; i--) tick(Date.now() - i * 2700);
// Reconstruct elapsed simulation slots on a free-tier cold start.
const now = Date.now();
while (last.ts + 2700 <= now) {
  db.exec("BEGIN IMMEDIATE");
  for (let i = 0; i < 512 && last.ts + 2700 <= now; i++)
    tick(last.ts + 2700, true);
  db.exec("COMMIT");
}
setTimeout(
  () => {
    tick();
    setInterval(() => tick(), 2700);
  },
  Math.max(1, last.ts + 2700 - Date.now()),
);
const check = (ok, status, error) => {
  if (!ok) throw Object.assign(new Error(error), { status });
};
const digest = (t) => createHash("sha256").update(t).digest("hex");
const derive = promisify(scrypt);
const random = () => randomBytes(32).toString("hex");
function userFor(req) {
  const token = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/,
  )?.[1];
  return (
    token &&
    sql(
      "SELECT id,name,email,role FROM users JOIN sessions ON uid=id WHERE sessions.hash=? AND expires>?",
    ).get(digest(token), Date.now())
  );
}
async function auth(signup, { name, email, password }) {
  check(
    typeof email === "string" &&
      email.length <= 254 &&
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) &&
      typeof password === "string" &&
      password.length >= 8 &&
      password.length <= 256,
    400,
    "Enter a valid email and a password of 8–256 characters.",
  );
  email = email.trim().toLowerCase();
  const row = sql("SELECT * FROM users WHERE email=?").get(email);
  const salt = row?.salt || random(),
    hash = await derive(password, salt, 64);
  if (signup) {
    check(
      typeof name === "string" && name.trim() && name.length <= 40,
      400,
      "Enter a display name.",
    );
    check(
      sql(
        "INSERT OR IGNORE INTO users(email,name,salt,hash,role) VALUES(?,?,?,?,'fan')",
      ).run(email, name.trim(), salt, hash.toString("hex")).changes,
      409,
      "Email already registered.",
    );
  } else
    check(
      row && timingSafeEqual(hash, Buffer.from(row.hash, "hex")),
      401,
      "Incorrect email or password.",
    );
  const user = sql("SELECT id,name,email,role FROM users WHERE email=?").get(
      email,
    ),
    token = random();
  sql("INSERT INTO sessions VALUES(?,?,?)").run(
    digest(token),
    user.id,
    Date.now() + 604800000,
  );
  return { user, token };
}
const since = (url) => {
  const n = Number(url.searchParams.get("since") || 0);
  check(Number.isSafeInteger(n) && n >= 0, 400, "Invalid sequence.");
  return n;
};
const files = {
  "/": "index.html",
  "/app.js": "app.js",
  "/style.css": "style.css",
  "/sw.js": "sw.js",
  "/icon.svg": "icon.svg",
  "/app.webmanifest": "app.webmanifest",
};
const server = createServer(async (req, res) => {
  const json = (obj, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(obj));
  };
  try {
    const url = new URL(req.url, "http://localhost"),
      path = url.pathname,
      get = req.method === "GET";
    if (get && Object.hasOwn(files, path)) {
      const file = files[path];
      res.setHeader(
        "Content-Type",
        {
          html: "text/html",
          js: "text/javascript",
          css: "text/css",
          svg: "image/svg+xml",
          webmanifest: "application/manifest+json",
        }[file.split(".").pop()] + "; charset=utf-8",
      );
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; frame-ancestors 'none'",
      );
      return res.end(readFileSync("public/" + file));
    }
    if (get && path === "/api/ai/status") return json(modelStatus());
    if (get && path === "/api/push/key") return json({ key: push.publicKey });
    if (get && path === "/api/time") return json({ now: Date.now() });
    if (get && path === "/api/health") return json({ status: "ok" });
    if (get && path === "/api/matches")
      return json({
        matches: [
          { id: "demo", status: "live", teams: ["IND", "AUS"], ...last },
        ],
      });
    const user = userFor(req);
    if (get && path === "/api/state")
      return json({
        recap: JSON.parse(
          sql("SELECT data FROM recaps ORDER BY innings DESC LIMIT 1").get()
            ?.data || "null",
        ),
        balls: current(),
        chat: messages(),
        leaderboard: board(),
        user: user || null,
        picks: user
          ? sql(
              "SELECT ov,bucket,innings FROM picks WHERE uid=? AND innings>=?",
            ).all(user.id, last.innings)
          : [],
      });
    let body = {};
    if (req.method === "POST") {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        check(raw.length <= 8192, 413, "Body too large.");
      }
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        check(false, 400, "Invalid JSON.");
      }
      check(body && typeof body === "object", 400, "Invalid body.");
      if (["/api/auth/signup", "/api/auth/login"].includes(path))
        return json(await auth(path.endsWith("signup"), body));
      if (path === "/api/auth/logout") {
        if (user)
          sql("DELETE FROM sessions WHERE hash=?").run(
            digest(req.headers.authorization.slice(7)),
          );
        return json({ ok: true });
      }
    }
    const action = path.match(/^\/api\/matches\/demo\/(\w+)$/)?.[1];
    check(action, 404, "Match not found.");
    if (get && action === "balls") {
      let cursor = since(url);
      const until =
        url.searchParams.get("limit") === "128"
          ? Math.min(last.seq, cursor + 128)
          : last.seq;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"balls":[');
      let first = true;
      while (cursor < until && !res.destroyed) {
        const rows = history(cursor, until);
        if (!rows.length) break;
        cursor = rows.at(-1).seq;
        const ready = res.write(
          (first ? "" : ",") +
            rows.map((r) => JSON.stringify(unpack(r.data))).join(","),
        );
        first = false;
        if (!ready)
          await new Promise((resolve) => {
            const done = () => {
              res.off("close", done);
              res.off("drain", done);
              resolve();
            };
            res.once("close", done);
            res.once("drain", done);
          });
        else await new Promise((resolve) => setImmediate(resolve));
      }
      return res.end("]}");
    }
    if (get && action === "leaderboard") return json({ leaderboard: board() });
    if (get && action === "chat") return json({ chat: messages() });
    check(req.method === "POST", 405, "Method not allowed.");
    if (action === "ask") {
      check(
        typeof body.question === "string" &&
          body.question.trim() &&
          body.question.length <= 300,
        400,
        "Ask a short question.",
      );
      return json({ answer: await answer(body.question, current()) });
    }
    check(user, 401, "Sign in to participate.");
    if (action === "push") {
      check(
        push.save(user.id, body.subscription, body.remove === true),
        400,
        "Invalid subscription or device limit reached.",
      );
      return json({ ok: true });
    }
    if (action === "simulate") {
      check(user.role === "admin", 403, "Admin only.");
      tick();
      return json(last);
    }
    if (action === "predictions") {
      const { innings, over, bucket } = body;
      check(
        Number.isInteger(innings) &&
          Number.isInteger(over) &&
          buckets.includes(bucket),
        400,
        "Invalid prediction.",
      );
      check(
        innings === last.innings + Number(last.end) &&
          over === (last.end ? 1 : last.over + 1) &&
          over <= 20,
        409,
        "This over is unavailable or locked.",
      );
      check(
        sql("INSERT OR IGNORE INTO picks VALUES(?,?,?,?,NULL)").run(
          user.id,
          innings,
          over,
          bucket,
        ).changes,
        409,
        "Already predicted.",
      );
      return json({ innings, over, bucket });
    }
    if (action === "chat") {
      const text = typeof body.text === "string" && body.text.trim();
      check(text && text.length <= 280, 400, "Enter 1–280 characters.");
      const limit = () =>
        check(
          sql("SELECT count(*) n FROM chat WHERE uid=? AND ts>?").get(
            user.id,
            Date.now() - 10000,
          ).n < 5,
          429,
          "Slow down. Five messages per ten seconds.",
        );
      limit();
      const allowed = await moderate(text);
      check(allowed !== null, 503, "Moderation unavailable. Try again.");
      check(allowed, 422, "Keep chat respectful.");
      limit();
      const ts = Date.now(),
        id = sql("INSERT INTO chat(uid,text,ts) VALUES(?,?,?)").run(
          user.id,
          text,
          ts,
        ).lastInsertRowid;
      const msg = { type: "chat", id, name: user.name, text, ts };
      broadcast(msg);
      return json(msg);
    }
    json({ error: "Not found." }, 404);
  } catch (e) {
    if (!e.status) console.error(e);
    json({ error: e.status ? e.message : "Server error." }, e.status || 500);
  }
});
server.on("upgrade", (req, socket, head) => {
  try {
    const url = new URL(req.url, "http://localhost"),
      seq = since(url);
    if (url.pathname !== "/ws" || url.searchParams.get("matchId") !== "demo")
      return socket.destroy();
    hub.handleUpgrade(req, socket, head, (ws) => {
      socket.setNoDelay(true);
      ws.on("error", () => ws.terminate());
      ws.on("pong", (payload) => {
        ws.alive = true;
        if (payload.toString() === ws.pendingTag) ws.pendingTag = null;
      });
      // Keep moving the replay boundary until there is no gap to live.
      ws.replaying = true;
      let cursor = seq;
      function pump() {
        if (ws.readyState !== 1) return;
        if (ws.bufferedAmount > 512000) return setTimeout(pump, 25);
        for (const row of history(cursor, last.seq)) {
          send(ws, JSON.stringify(unpack(row.data)));
          cursor = row.seq;
        }
        if (cursor < last.seq) return setImmediate(pump);
        // No yield between catching up and opting into live delivery.
        ws.replaying = false;
      }
      pump();
    });
  } catch {
    socket.destroy();
  }
});
setInterval(() => {
  for (const ws of hub.clients) {
    if (ws.alive === false) {
      ws.terminate();
      continue;
    }
    ws.alive = false;
    ws.ping();
  }
}, 15000);
server.listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "0.0.0.0",
  () => console.log("Krikbuzz Live ready", server.address().port),
);
