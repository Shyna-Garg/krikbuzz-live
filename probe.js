const url = new URL(process.argv[2]);
const response = await fetch(new URL("/api/matches", url));
const [{ seq }] = (await response.json()).matches;
const endpoint = new URL("/ws?matchId=demo&since=" + seq, url);
endpoint.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const timeout = setTimeout(() => {
  console.error("Timed out waiting for deliveries");
  process.exit(1);
}, 20000);
const results = await Promise.all(
  Array.from(
    { length: 50 },
    () =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(endpoint);
        const delays = [];
        socket.onerror = () => reject(Error("Socket connection failed"));
        socket.onmessage = ({ data }) => {
          const b = JSON.parse(data);
          if (b.type !== "ball") return;
          if (b.seq !== seq + delays.length + 1)
            return reject(Error("Sequence gap"));
          delays.push(Date.now() - b.ts);
          if (delays.length === 4) {
            socket.close();
            resolve(delays.slice(1));
          }
        };
      }),
  ),
);
clearTimeout(timeout);
const max = Math.max(...results.flat());
console.log("50 clients, 150 deliveries after warm-up, max delay (ms)", max);
if (max >= 1000 || Math.min(...results.flat()) < 0) process.exitCode = 1;
