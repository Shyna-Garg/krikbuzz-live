// Secondary gateway. All writes and simulation stay on the primary.
import { createServer, request } from "node:http";
import { WebSocketServer } from "ws";
import { createClient } from "redis";
const origin = new URL(process.env.PRIMARY_URL);
if (origin.protocol !== "http:") throw Error("Use a private HTTP primary");
const server = createServer((req, res) => {
  const upstream = request(
    {
      hostname: origin.hostname,
      port: origin.port,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: origin.host },
    },
    (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});
const hub = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const sub = createClient({ url: process.env.REDIS_URL });
sub.on("error", (err) => console.error(err.message));
await sub.connect();
let latest = 0;
function send(ws, msg) {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > 8e6) return ws.close(1013);
  ws.send(JSON.stringify(msg));
  if (msg.type === "ball") ws.cursor = msg.seq;
}
async function catchUp(ws) {
  if (ws.busy) return;
  ws.busy = true;
  try {
    while (ws.readyState === 1) {
      if (ws.bufferedAmount > 512000) {
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      const res = await fetch(
        new URL("/api/matches/demo/balls?limit=128&since=" + ws.cursor, origin),
        { signal: AbortSignal.timeout(5000) },
      );
      if (!res.ok) throw Error("History unavailable");
      const { balls } = await res.json();
      for (const ball of balls) send(ws, ball);
      if (!balls.length || (balls.length < 128 && ws.cursor >= latest)) break;
    }
  } catch {
    ws.close(1013);
  } finally {
    ws.busy = false;
  }
}
await sub.subscribe("krikbuzz:demo", (data) => {
  const m = JSON.parse(data);
  if (m.type === "ball") latest = Math.max(latest, m.seq);
  for (const ws of hub.clients) {
    if (m.type !== "ball") {
      send(ws, m);
      continue;
    }
    if (ws.busy || ws.cursor >= m.seq) continue;
    if (ws.cursor + 1 === m.seq) send(ws, m);
    else catchUp(ws);
  }
});
// Repair a missed publication, including a gap during Redis reconnect.
setInterval(async () => {
  if (!hub.clients.size) return;
  try {
    const r = await fetch(new URL("/api/matches", origin), {
      signal: AbortSignal.timeout(2000),
    });
    latest = Math.max(latest, (await r.json()).matches[0].seq);
    for (const ws of hub.clients)
      if (!ws.busy && ws.cursor < latest) catchUp(ws);
  } catch {}
}, 3000);
server.on("upgrade", (req, socket, head) => {
  try {
    const url = new URL(req.url, origin),
      cursor = Number(url.searchParams.get("since") || 0);
    if (
      url.pathname !== "/ws" ||
      url.searchParams.get("matchId") !== "demo" ||
      !Number.isSafeInteger(cursor) ||
      cursor < 0
    )
      return socket.destroy();
    hub.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => ws.terminate());
      ws.cursor = cursor;
      catchUp(ws);
    });
  } catch {
    socket.destroy();
  }
});
server.listen(
  Number(process.env.PORT || 3001),
  process.env.HOST || "0.0.0.0",
  () => console.log("Gateway ready", server.address().port),
);
