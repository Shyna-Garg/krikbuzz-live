# How Krikbuzz Live works

## System diagram

```mermaid
flowchart TD
    Fan[Mobile browser] <-->|HTTP and WebSocket| Primary[Node API and primary hub]
    Timer[2.7 second simulator] --> Primary
    Primary <-->|Commit and replay| DB[(SQLite on persistent volume)]
    Primary <-->|Bounded inference requests| Model[SmolLM2 worker]
    Primary -->|Wicket| Push[Web Push service]
    Push --> SW[Browser service worker]
    SW --> Fan
    Primary -.->|Optional publish| Redis[(Redis Pub/Sub)]
    Redis -.-> Gateway[Secondary WebSocket gateway]
    Gateway -.->|HTTP proxy and gap repair| Primary
    Fan -.->|Optional second connection path| Gateway
```

Solid paths show the primary deployment. Dashed paths show the optional two-instance configuration. The primary commits each ball before broadcasting it. Commentary runs independently and may arrive later with the same sequence number.

## Data model

SQLite stores a single match, `demo`. The match identifier is implicit. All innings use a monotonically increasing sequence. User references below are application-level relationships.

| Table | Key | Stored data and use |
| --- | --- | --- |
| users | id, unique email | Display name, random salt, scrypt hash and role |
| sessions | hash | Token digest mapped to uid and expiry time |
| balls | seq | Innings and versioned delivery snapshot, including score, players, timestamp and commentary. Indexed by innings and sequence. |
| picks | uid, innings, ov | One bucket per fan and over. NULL points mean pending. The leaderboard sums settled points. |
| chat | id | Author uid, text and timestamp. The uid and time index supports the rolling limit. |
| recaps | innings | JSON summary and three highlights |
| push_keys | id | Server VAPID key pair retained across restarts |
| subscriptions | endpoint | Subscriber uid and browser push subscription data |

## Design trade-offs

- SQLite makes a ball and its prediction settlement atomic on one volume. A single writer simplifies ordering but limits failover. Supporting simultaneous matches would require match-scoped keys, cursors and channels.
- Complete score snapshots use more storage than raw events. They make startup and reconnect independent of a full historical recomputation.
- The primary spreads large broadcasts over at most 100 ms to reduce simultaneous network writes. A per-socket queue preserves event order. Ping and pong frames check responsiveness. Replay uses the last applied sequence.
- The small local model avoids paid inference and limits memory use. Constrained choices reduce numerical errors and restrict answer variety. A sleeping container can reconstruct elapsed simulation slots on wake but cannot serve live events during downtime.

## From timer to phone

One primary Node process owns the simulator, HTTP routes and WebSocket hub. SQLite runs in WAL mode on a persistent volume. On boot the process loads the highest stored sequence and resumes from its complete score snapshot. On a fresh database it creates sample history. On restart it simulates elapsed 2.7-second slots in transactions of up to 512 records. These reconstructed deliveries use factual template commentary and never trigger stale push notifications. A compact, versioned array stores each snapshot. Readers accept both formats and expose the same named JSON fields.

Each tick reduces the previous state and a random event into a new snapshot. A wide or no-ball adds one extra and leaves the legal count unchanged. A wicket consumes a legal ball. Odd batter runs change strike and six legal balls swap ends. Run rate is total runs times six divided by legal deliveries, rounded only for display. The simplified simulator excludes byes, run-outs, free hits and runs off a no-ball.

The innings ends after 120 legal balls, ten wickets or a successful chase. Australia chases India's total plus one. A fresh India innings follows the chase. The global sequence and innings ID keep increasing so keys never collide across loops.

## How a reconnect catches up

1. The browser fetches the current innings snapshot and uses its final sequence as the WebSocket cursor. After a disconnect it retains the last applied sequence in memory.
2. The hub marks the socket as replaying and reads at most 128 ordered records per batch. It yields between batches and pauses when buffered bytes exceed 512 KB. Other fans continue receiving live balls.
3. During replay, the normal broadcast skips that socket for ball events. Newly committed balls enter the next query. The final comparison with the latest sequence and the change to live mode occur in one synchronous turn. The same socket preserves send order.
4. The browser ignores duplicates and reconnects if it detects a gap. HTTP history uses an upper bound captured at request time. A new page load starts from a fresh snapshot. Chat and rankings refresh separately.

Ball insertion and prediction settlement commit together before broadcast. A crash after commit is recoverable through replay. Heartbeats remove dead sockets. Slow live clients with more than 8 MB queued must reconnect.

## Predictions, identity and chat

The server hashes passwords with scrypt and individual random salts. Seven-day opaque bearer tokens have 256 random bits. Only their SHA-256 digests are stored. Each protected call reads the current role from the database. The browser stores tokens locally, so script injection is a risk. UI text uses textContent and the page restricts script sources.

Only the next over accepts picks. A unique key on user, innings and over prevents duplicate submissions. Once the first delivery arrives, even a wide, the over is locked. The last legal delivery or innings end settles picks on actual runs, including extras. Exact, adjacent and opposite buckets earn 10, 3 and 0 points. An unplayed future over is voided. The leaderboard sums settled points across the demo.

Chat checks the last ten seconds of accepted messages before moderation and again immediately before insertion. There is no await between the second check and the insert. The sixth accepted attempt in the window gets 429. Blocked content gets 422.

## Redis fan-out

An optional second Node process runs gateway.js. It subscribes before accepting sockets, proxies ordinary HTTP to the primary and fetches missed deliveries in pages of 128. A busy socket skips ball broadcasts until its cursor reaches the observed high-water mark. If Redis misses a publication, a gap in the next sequence triggers HTTP repair. A three-second poll covers idle gaps. The primary continues serving its clients during a Redis outage. The secondary can exceed the latency target during recovery. Ephemeral chat and ranking events refresh on reconnect.

## Local inference and notifications

The default container loads a quantized SmolLM2 model in a worker thread. The worker serializes inference, constrains generation with a grammar and discards expired work. At most eight callers wait for local results. A timeout falls back to immediate commentary or the local question parser. Moderation combines explicit abuse checks with an offensive-language classifier. It can misclassify banter or miss abuse, especially in unfamiliar languages. Setting AI_KEY selects the remote provider instead.

Wickets enqueue Web Push after the ball broadcast. The application accepts HTTPS subscription endpoints from known browser push services, stores device keys privately, sends short-lived notifications in batches of ten and removes expired endpoints. Browser permission, OS policy and provider delivery are outside the match server.

## Why generated numbers cannot reach the scorecard

The model has no database tools. The server computes the top scorer, wickets, boundaries, target and rate from the current innings. It sends facts and an untrusted question to a classifier. Only a recognized intent can select a server-rendered fact. Exact local questions take precedence. Unknown requests get a refusal. Misclassification can still return an irrelevant fact. A tied top score uses the first batter encountered.

While there are no viewers or gateways, the server reuses one model-generated line per event type with batter and bowler placeholders. With fans connected it requests a fresh line per delivery. Every ball immediately carries a deterministic line. A separate model call selects from full lines derived exclusively from that delivery. Only exact allowed text can replace the provisional line. The update is persisted by sequence and broadcast separately. The innings recap uses the same restriction with three computed highlights. This limits creative variation. A provider failure cannot delay the next ball.

## What breaks at 100,000 fans

Socket descriptors, per-connection buffers and one process's broadcast loop are the first risks. A 500-byte event times 100,000 is roughly 50 MB per tick before TLS and framing. Synchronized reconnects also compete with writes. SQLite, the single host and the local timer are deliberate demo constraints.

For a larger deployment, elect one fenced simulator per match, use Postgres with a unique match and sequence key plus a transactional outbox, and publish committed records through Redis to multiple WebSocket gateways. Subscribe before replay, buffer live events, replay through a captured watermark, then drain in order with deduplication. Repair Redis gaps from durable history. Move chat quotas into atomic shared counters, isolate model calls behind bounded queues and add gateway limits for auth, questions and history. Measure tail latency, event-loop lag, buffered bytes and replay depth. The included Redis gateway distributes socket load. The simulator and database remain single points of failure.

## Verification

Run node check-ai.js with the downloaded model for live inference checks. Run npm test for two-gateway Redis fan-out, push endpoint validation, scoring boundaries, extras, innings rollover, signup, login, role checks, chat moderation and limits, predictions, HTTP history, 50 simultaneous WebSocket clients, reconnect and mocked model responses. Tests start a separate loopback server on a random port. The deployment probe measures server timestamp to client receipt, which includes clock skew. A local test cannot establish public latency or uptime.
