# Krikbuzz Live

[Open the live match centre](https://krikbuzz-live-production-715b4735.up.railway.app/)
Follow a simulated India vs Australia T20, predict the next over, chat, and ask about the current innings. The demo starts with 48 synthetic deliveries and continues every 2.7 seconds. Names and results are fictional match data.

## Run locally

Use Node.js 24 with npm, a POSIX shell, curl and a SHA-256 utility. Copy the tracked [.env.example](.env.example) to a private .env file. The npm start command uses exported variables and built-in defaults. Run these commands from the project directory.

```sh
npm ci
cp -n .env.example .env
npm run model
node check-ai.js
npm test
node --env-file=.env server.js
```

Open http://localhost:3000. Anyone can watch or ask a question. Create an account with a display name, email and password of at least eight characters to predict or chat. Use a test password. Email ownership is not verified. The database lives at `data/live.sqlite` by default. Node may print an experimental SQLite warning.

To grant admin access, verify the account holder independently and run `node admin.js registered@example.org` from the server with the same DATA_DIR. The simulation endpoint adds one random delivery. Signup ignores any supplied role.

## Reviewer access and test logins

The [live demo](https://krikbuzz-live-production-715b4735.up.railway.app/) opens without a login. Try **Who is the top scorer?** and compare the answer with **Scorecard**. For predictions and chat, choose **Sign in → Create an account**. Use a fresh email address and a unique test password of at least eight characters. Sign out and sign in again with the same credentials. No email verification is required. The public service has no shared admin login.

For reproducible fan and admin logins on a **fresh local database**, start the server on 127.0.0.1 with the environment example below. Run this in a second terminal from the project root. It creates two local accounts, prints a random test password for this run, then promotes only the local reviewer account.

```sh
demo_password=$(node -p "require('node:crypto').randomBytes(16).toString('hex')")
for role in fan reviewer; do
  curl --fail --silent --show-error -o /dev/null \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$role@example.test\",\"password\":\"$demo_password\",\"name\":\"$role\"}" \
    http://127.0.0.1:3000/api/auth/signup || exit 1
done
node --env-file=.env admin.js reviewer@example.test
printf 'Local test password for both accounts: %s\n' "$demo_password"
```

| Login | Expected access |
| --- | --- |
| fan@example.test | Predict and chat. POST to simulate returns 403. |
| reviewer@example.test | Same features plus POST to simulate, which adds one ball. |

Use the generated password with the sign-in form or POST /api/auth/login. The automated tests create isolated users in temporary databases and require no manual setup.

## Feature status

| Requirement | Status and how to check |
| --- | --- |
| M1 · Identity and roles | Signup, login, bearer tokens, logout and server-side fan/admin checks are covered by API tests, except logout which is available from the UI. |
| M2 · Live scoring | The demo stores each delivery. Compare the scorecard with the balls route. Wides and no-balls add runs without advancing legal balls. |
| M3 · Delivery and replay | Run `node probe.js https://krikbuzz-live-production-715b4735.up.railway.app 20` for 50 clients and 1,000 live messages. The probe checks sequence order and clock uncertainty. Public latency varies and some runs exceed the conservative one-second bound. |
| M4 · Predictions | Pick a bucket before the next over. Duplicate and late picks are rejected. Settlement awards 10, 3 or 0 points and updates the leaderboard. |
| M5 · Chat | Tests cover abuse rejection (422) and the five-message limit per ten seconds (429). Model moderation can make classification errors. |
| M6 · AI | Live commentary updates asynchronously. Questions use recorded statistics. Try an unsupported prediction to see a refusal. |
| M7 · Client | Responsive layout, keyboard controls, live regions, loading, empty and reconnect states are implemented. No formal accessibility certification. |
| G1 · Redis | Two gateways tested locally. The public deployment uses one primary. |
| G2 · Recap | Each completed live innings produces a summary and three computed highlights. |
| Bonus | Offline scorecard, voice input and opt-in Web Push are implemented. Device and browser coverage is incomplete. |

## AI usage log

| Date | Tool | Use and verification |
| --- | --- | --- |
| 26 Dec 2026 | OpenAI Codex | Generated and edited the application, tests, deployment configuration and documentation. Assisted with deployment, debugging and public WebSocket probes. The repository contains the implementation and test history. |
| 26 Dec 2026 | Qwen2.5 0.5B Instruct | Initial local inference experiments for commentary, moderation, Q&A and summaries. Replaced to reduce memory use on the free host. |
| 26 Dec 2026 | SmolLM2 135M Instruct | Current local model. Tested using `node check-ai.js` against benign and abusive chat, a known score, an unsupported question, commentary and a recap. |

The model selects from delivery-specific lines and classifies questions. The server computes every displayed statistic. When there are no viewers or gateways, the server reuses generated wording per event type. Initial and recovered history uses templates. See [grounding and trade-offs](ARCHITECTURE.md) for the failure modes.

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
| POST /api/auth/signup, POST /api/auth/login | Accept email and password, plus name on signup. Return token and user |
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
