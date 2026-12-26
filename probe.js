const url = new URL(process.argv[2]);
async function cursor() {
  return (await (await fetch(new URL("/api/matches", url))).json()).matches[0]
    .seq;
}
const count = Number(process.argv[3] || 5);
const clock = () => performance.timeOrigin + performance.now();
async function calibrate() {
  let best = { rtt: Infinity };
  for (let i = 0; i < 6; i++) {
    const t = clock();
    const { now } = await (await fetch(new URL("/api/time", url))).json();
    const end = clock();
    if (end - t < best.rtt)
      best = { rtt: end - t, offset: now - (end + t) / 2 };
  }
  console.log("Clock offset and minimum round trip in ms", best);
  return best;
}
const sync = await calibrate();
const seq = await cursor();
const endpoint = new URL("/ws?matchId=demo&since=" + seq, url);
endpoint.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const timeout = setTimeout(
  () => {
    console.error("Timeout");
    process.exit(1);
  },
  45000 + count * 3000,
);
const start = Date.now();
let barrier = Infinity;
const sockets = Array.from({ length: 50 }, () => {
  const socket = new WebSocket(endpoint);
  const open = new Promise((resolve) => (socket.onopen = resolve));
  let last = seq;
  const samples = [];
  const done = new Promise((resolve) => {
    socket.onerror = () => {
      throw Error("Connection failed");
    };
    socket.onmessage = ({ data }) => {
      const b = JSON.parse(data);
      if (b.type !== "ball") return;
      if (b.seq !== ++last) throw Error("Sequence gap");
      // Check replay continuity too, but measure only balls produced after all connections opened.
      if (b.seq <= barrier) return;
      samples.push(clock() + sync.offset - b.ts);
      if (samples.length === count) {
        socket.close();
        resolve(samples);
      }
    };
  });
  return { open, done };
});
await Promise.all(sockets.map((x) => x.open));
console.log("All 50 sockets open after", Date.now() - start, "ms");
barrier = await cursor();
console.log("Replay verified from", seq, "through", barrier);
const results = await Promise.all(sockets.map((x) => x.done));
clearTimeout(timeout);
const max = results[0].map((_, i) => Math.max(...results.map((r) => r[i])));
console.log(
  count * 50,
  "live deliveries, maximum ms by ball",
  max.map(Math.round),
);
const ordered = results.flat().sort((a, b) => a - b);
console.log(
  "p99 ms",
  Math.round(ordered[Math.ceil(ordered.length * 0.99) - 1]),
  "late messages",
  ordered.filter((x) => x >= 1000).length,
);
const after = await calibrate();
const uncertainty =
  Math.max(sync.rtt, after.rtt) / 2 + Math.abs(after.offset - sync.offset);
console.log(
  "Max estimate plus clock uncertainty",
  Math.ceil(Math.max(...max) + uncertainty),
);

if (
  Math.max(...max) + uncertainty >= 1000 ||
  Math.min(...results.flat()) < -uncertainty
)
  process.exitCode = 1;
