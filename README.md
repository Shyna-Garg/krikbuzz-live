# Krikbuzz Live

Follow a simulated India vs Australia T20, predict the next over, chat, and ask about the current innings. The demo starts with 48 synthetic deliveries and continues every 2.7 seconds. Names and results are fictional match data.

## Run locally

Use Node.js 24 with npm. Run these commands from the project directory.

```sh
npm ci
npm test
npm start
```

Open http://localhost:3000. Anyone can watch or ask a question. Create an account with a display name, email and password of at least eight characters to predict or chat. Use a test password. Email ownership is not verified. The database lives at `data/live.sqlite` by default. Node may print an experimental SQLite warning.

To grant admin access, verify the account holder independently and run `node admin.js registered@example.org` from the server with the same DATA_DIR. The simulation endpoint adds one random delivery. Signup ignores any supplied role.

## AI configuration

Set these in the hosting service's secret manager or local process environment before startup.

| Variable | Purpose |
| --- | --- |
| AI_KEY | Server-only API key for an OpenAI-compatible chat completions provider |
| AI_URL | Full chat completions endpoint, default https://api.openai.com/v1/chat/completions |
| AI_MODEL | Provider model ID, default gpt-4o-mini |
| DATA_DIR | Writable persistent directory, default data |
| PORT, HOST | Defaults are 3000 and 0.0.0.0 |

With a key, live deliveries trigger a constrained commentary request. Questions use intent classification and chat uses moderation. The provider receives ball facts, question text or chat content. Without a key, the app uses fixed commentary, a limited English question parser and a basic abuse filter. This mode cannot provide semantic moderation. With a key configured, moderation outages return 503. Commentary and questions can fall back to local results. The initial historical seed uses templates.

At one request per delivery, budget for about 32,000 commentary requests per day plus chat, recaps and questions. Configure spend controls before making it public.

## Deployment

Run one always-on Docker service with persistent storage at /data, writable by UID 1000. Route HTTPS and WebSocket upgrades to the same process. Disable sleeping and automatic replica scaling. Use /api/health for readiness. The Dockerfile runs as the node user. A mounted disk may require an ownership change on the host. Keep the service funded and active through 31 January 2027.

```sh
docker build -t krikbuzz-live .
docker run --rm -p 3000:3000 -v krikbuzz-data:/data -e AI_KEY -e AI_MODEL -e AI_URL krikbuzz-live
```

After deploying, verify health, sign up, submit a pick and wait for settlement. Disconnect and reconnect with the previous sequence. Restart the service and check that the sequence and account survive. Confirm provider calls in the provider dashboard. Run the read-only fan-out check from a machine with a synchronized clock using `node probe.js https://your-host`.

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

After a successful online visit, the service worker caches the shell and local storage keeps the current innings for offline viewing. Use HTTPS or localhost. Voice questions require browser speech recognition and microphone permission. Wicket alerts work while the page is open. There is no background push service.

See [ARCHITECTURE.md](ARCHITECTURE.md) for replay, scoring, grounding, tests and scaling limits.
