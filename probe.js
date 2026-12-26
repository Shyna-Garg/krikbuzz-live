const url = new URL(process.argv[2]);
async function cursor() {
  return (await (await fetch(new URL("/api/matches", url))).json()).matches[0]
    .seq;
}
const seq = await cursor();
const endpoint = new URL("/ws?matchId=demo&since=" + seq, url);
endpoint.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const timeout = setTimeout(() => {
  console.error("Timeout");
  process.exit(1);
}, 45000);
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
      samples.push(Date.now() - b.ts);
      if (samples.length === 5) {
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
console.log("250 live deliveries, maximum ms by ball", max);
if (Math.max(...max) >= 1000 || Math.min(...results.flat()) < 0)
  process.exitCode = 1;
