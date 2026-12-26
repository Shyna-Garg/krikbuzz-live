# Krikbuzz Live

[Open the live match centre](https://krikbuzz-live-production-715b4735.up.railway.app/)
Follow a simulated India vs Australia T20, predict the next over, chat, and ask about the current innings. The demo starts with 48 synthetic deliveries and continues every 2.7 seconds. Names and results are fictional match data.

## Run locally

Use Node.js 24 with npm. Run these commands from the project directory.

```sh
npm ci
npm run model
node check-ai.js
npm test
npm start
```

Open http://localhost:3000. Anyone can watch or ask a question. Create an account with a display name, email and password of at least eight characters to predict or chat. Use a test password. Email ownership is not verified. The database lives at `data/live.sqlite` by default. Node may print an experimental SQLite warning.

To grant admin access, verify the account holder independently and run `node admin.js registered@example.org` from the server with the same DATA_DIR. The simulation endpoint adds one random delivery. Signup ignores any supplied role.

## AI configuration

The model script downloads [SmolLM2 135M Instruct Q5_K_M](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF) and verifies a pinned SHA-256 digest. Allow about 113 MB for the weights. The model runs locally in a worker thread with constrained decoding. No provider key is necessary. Check /api/ai/status for local readiness and the completed inference count. Run node check-ai.js separately to exercise real model outputs. The test suite uses a temporary Redis instance. Installing dev dependencies may require a C compiler and make.

Optional overrides go in the service secret manager or process environment.

| Variable | Purpose |
| --- | --- |
| LOCAL_AI | Set to off to disable local inference |
| MODEL_PATH | Defaults to models/smol.gguf |
| AI_KEY | Server-only API key for an OpenAI-compatible chat completions provider |
| AI_URL | Full chat completions endpoint, default https://api.openai.com/v1/chat/completions |
| AI_MODEL | Provider model ID, default gpt-4o-mini |
| DATA_DIR | Writable persistent directory, default data |
| PORT, HOST | Defaults are 3000 and 0.0.0.0 |

With a key, live deliveries trigger a constrained commentary request. Questions use intent classification and chat uses moderation. The provider receives ball facts, question text or chat content. Without a key or local weights, the app uses fixed commentary, a limited English question parser and a basic abuse filter. This mode cannot provide semantic moderation. With either model configured, moderation outages return 503. Commentary and questions can fall back to local results. The initial historical seed uses templates.

For hosted AI only, at one request per delivery, budget for about 32,000 commentary requests per day plus chat, recaps and questions. Configure spend controls before making it public.

## Deployment

Run one Docker service with persistent storage at /data, writable by UID 1000. Route HTTPS and WebSocket upgrades to the same process. Disable automatic replica scaling on the primary. For uninterrupted simulation the host must support always-on compute. Railway Free may sleep after idle periods and pauses service if usage exceeds the allowance. On wake the server reconstructs missed simulated deliveries from the last durable timestamp. This restores match continuity but cannot provide uninterrupted wall-clock availability. Use /api/health for readiness. The Docker image includes the local model by default. Its entrypoint assigns /data to the node user and drops privileges. For hosted AI, build with --build-arg BUNDLE_MODEL=no. The Railway configuration selects the Dockerfile and health path. Attach the volume and enable public networking in the host dashboard. Keep the service funded and active through 31 January 2027.

```sh
docker build -t krikbuzz-live .
docker run --rm -p 3000:3000 -v krikbuzz-data:/data -e AI_KEY -e AI_MODEL -e AI_URL krikbuzz-live
```

After deploying, verify health, sign up, submit a pick and wait for settlement. Disconnect and reconnect with the previous sequence. Restart the service and check that the sequence and account survive. Check the local inference counter or the provider dashboard. Run the read-only fan-out check from a machine with a synchronized clock using `node probe.js https://your-host`.

## Contract

All match routes use the ID `demo`. POST bodies are JSON. Protected requests require `Authorization: Bearer <token>`.

| Route | Behaviour |
| --- | --- |
| GET /api/health | Returns status ok |
| POST /api/auth/signup, /api/auth/login | Accept email and password, plus name on signup. Return token and user |
| GET /api/matches | matches array with the latest delivery and score |
| GET /api/matches/demo/balls?since=42 | balls array, strictly after the supplied sequence |
| WS /ws?matchId=demo&since=42 | Ordered ball events plus chat, commentary, summary and leaderboard events |
| POST /api/matches/demo/predictions | Authenticated. Use integer innings and over, with bucket 0-5, 6-10 or 11+ |
| GET /api/matches/demo/leaderboard | Top 100 cumulative fan totals |
| GET or POST /api/matches/demo/chat | Recent chat or authenticated post with text |
| POST /api/matches/demo/ask | Send question and receive answer |
| POST /api/matches/demo/simulate | Admin only |

The innings counter increases across loops. Over numbers are one-based. Use the latest ball's over plus one, or the next innings and over 1 when end is true. The scoreboard uses conventional completed overs and legal balls. The latest 24 deliveries appear in the feed.

## Browser features

After a successful online visit, the service worker caches the shell and local storage keeps the current innings for offline viewing. Use HTTPS or localhost. Voice questions require browser speech recognition and microphone permission. Signed-in fans can opt into Web Push for wickets on supported browsers. The server saves VAPID keys and subscriptions in SQLite. Set VAPID_SUBJECT to your contact URI if needed. The browser falls back to page alerts when push is unavailable.

## Two WebSocket instances

Start a private Redis service and set REDIS_URL on the primary before npm start. In a second process, set the same REDIS_URL, PRIMARY_URL=http://127.0.0.1:3000 and PORT=3001, then run npm run gateway. Replace loopback with the private primary address on separate machines. Route client traffic to either instance. Only the primary needs a volume or model. Use a private network for the upstream HTTP connection. The secondary proxies HTTP and receives live events from Redis. The integration test launches both processes and splits 50 clients between them.

See [ARCHITECTURE.md](ARCHITECTURE.md) for replay, scoring, grounding, tests and scaling limits.
