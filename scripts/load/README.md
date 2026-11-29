# MCP load / stress test (k6 in Docker)

Measures how `POST /api/mcp` behaves under rising traffic: `get_board` (80 %) and `add_task` (20 %) over plain HTTP JSON-RPC.
**Local only.** The script refuses any `BASE_URL` that is not localhost / `host.docker.internal`. Never run it against production: it writes real rows and audit entries into the shared free-tier Supabase project (as the e2e user).

No npm dependency: k6 runs from the `grafana/k6` Docker image (Docker Desktop must be running).

## Why 10 keys
Every API key is limited to 120 calls per minute (`05-MCP-AND-KEYS.md`). One key would hit `rate_limited` at 2 req/s, so the test spreads virtual users (VUs) over a pool of keys: 9 for the load, 1 reserved for the "hammer" check. The user can hold at most 10 active keys, so the pool is exactly 10.

## Run it
All commands from the repo root; wait for the DB-test lock if another agent runs `test:int` / Playwright.

```bash
# 1. production build, served locally (uses .env.local, same DB as the tests)
npm run build
EMAIL_MOCK=1 ALLOWED_EMAIL="$E2E_EMAIL" npx next start -p 3700 &

# 2. 10 keys for the e2e user (+ wipes the e2e user's tasks/keys/audit first)
node scripts/load/keys.js create 10

# 3. scenarios (results are printed and saved to scripts/load/results/<scenario>.{txt,json})
docker run --rm -i -v "$PWD/scripts/load:/load" -e SCENARIO=hammer grafana/k6 run /load/mcp-load.js   # one key beyond 120/min
docker run --rm -i -v "$PWD/scripts/load:/load" -e SCENARIO=load   grafana/k6 run /load/mcp-load.js   # ramp 1 -> 5 -> 10 -> 20 VUs, 1 s think time, ~3 min
docker run --rm -i -v "$PWD/scripts/load:/load" -e SCENARIO=stress grafana/k6 run /load/mcp-load.js   # same ramp, 0.1 s think time

# 4. clean up: keys, tasks and audit rows of the e2e user; stop the server
node scripts/load/keys.js cleanup
```

On Windows (Git Bash) prefix the `docker run` lines with `MSYS_NO_PATHCONV=1` so `/load` is not rewritten.

## Scenarios
| `SCENARIO` | VUs | Think time | What it shows |
|---|---|---|---|
| `load` (default) | 1 → 5 → 10 → 20 over ~3 min | 1 s | Latency of normal-but-busy use; stays under the keys' total allowance (9 keys × 120/min = 18 req/s). |
| `stress` | same ramp | 0.1 s | Past the limit: the keys run out and calls become `rate_limited:`; latency and error rate show what the server does when over-driven. |
| `hammer` | 1 VU, 150 calls back to back on one key | none | Beyond 120/min the answer must be `rate_limited:`, never an error. |

Output columns: `calls`, `p50/p95/p99` latency per bucket of active VUs (≤1, ≤5, ≤10, ≤20), `errors` (anything that is not `ok` or `rate_limited`), `rate_limited`.
Counts of `ok`, `rate_limited`, tool errors and HTTP errors are in the header lines.

Keep the volume modest: the whole sequence is a few thousand calls. Latency includes two Supabase round trips per call (rate-limit window and audit row) over the internet to the shared free-tier database, so absolute numbers depend on the network.
