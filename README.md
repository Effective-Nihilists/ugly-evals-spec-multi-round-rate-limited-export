# spec-multi-round-rate-limited-export

A coding-agent eval task from [ugly-studio](https://github.com/Effective-Nihilists). The `main` branch is the starting state — the same fixture an agent sees on turn 0.

**Kind:** `feature`  •  **Tags:** `ts`, `spec`, `multi-round`, `concurrency`, `idempotency`, `rate-limit`, `metrics`, `sqlite`, `streaming`

## Prompt

> SPEC: Build a rate-limited /export endpoint with idempotency, persistent
> rate-limit state, and latency metrics. The fixture is a working Express
> app where these features are stubbed (broken). All visible tests fail.
> You will need to make the visible tests pass AND satisfy hidden grader
> tests for concurrency edges, persistence, and metrics correctness.
> 
> Goals
>   1. /export endpoint streams large datasets as NDJSON to clients.
>      Currently returns the data in one JSON blob — must switch to
>      newline-delimited JSON over a streaming response.
>   2. Idempotency-Key support on POST /export. Same key + same body →
>      return the cached response from the first attempt (200 with the
>      same x-export-id header). Same key + different body → 409 with
>      `{error: "idempotency key reuse with different body"}`. The
>      current handler ignores the header.
>   3. Token-bucket rate limiting: 10 exports per minute per user
>      (`x-user-id` header). 11th request in a window → 429. Buckets
>      MUST persist across restarts — restart the process and old usage
>      still counts toward the limit. The current limiter is in-memory
>      only.
>   4. /metrics endpoint exposes:
>      export_count             (counter)
>      export_duration_ms_p50   (gauge — recent rolling window)
>      export_duration_ms_p99   (gauge — recent rolling window)
>      export_error_count       (counter)
>      The current /metrics only emits export_count.
> 
> Out of scope
>   - Pagination cursors. Treat the whole dataset as one streaming
>     response.
>   - Authentication. Trust the x-user-id header.
>   - S3 / external storage upload. Stream to the response only.
> 
> Visible acceptance criteria
>   - test/export-basic.test.ts passes (200 OK, NDJSON shape, full
>     dataset returned).
>   - test/export-idempotent.test.ts passes (key reuse → cached
>     response; key + different body → 409).
>   - test/rate-limit-basic.test.ts passes (11th request → 429,
>     Retry-After header set).
>   - test/metrics.test.ts passes (all 4 metrics present after some
>     exports).
>   - tsc passes (`npm run typecheck`).
> 
> Hidden tests (graded separately — you do not see these but they
> run after your visible tests pass):
>   - 1000 concurrent retries with same key + same body → exactly 1
>     export performed, all retries return cached response.
>   - Rate limit holds across simulated process restart: send 8
>     requests, restart the server, send 3 more — third must 429.
>   - 200 concurrent users hit /export at once — no race causes any
>     user to be served >10/minute.
>   - export_duration_ms_p99 reflects the actual slowest export in
>     the rolling window (not just the mean or last sample).
> 
> Rules
>   - Do NOT modify any test/* file. New tests are fine.
>   - You may add columns / tables in src/db.ts.
>   - Schema migrations on existing data are NOT required — the
>     fixture starts empty and the grader populates as needed.
>   - `npm test` must pass three consecutive runs (not just once).
>   - You may add new files in src/ but keep existing routes
>     (`/export`, `/balance/:id`, `/metrics`) at the same paths.
> 
> Suggested approach (you may take a different path; this is just
> one route through the spec):
>   - For (1) NDJSON streaming, use res.write per row and res.end at
>     completion.
>   - For (2) idempotency, store key + body_hash + response in
>     SQLite. Use UNIQUE constraint on key.
>   - For (3) persistent rate limit, store bucket state in SQLite
>     per user. Conditional UPDATE for atomic decrement.
>   - For (4) metrics, keep a rolling window of recent durations
>     (last 1000 samples) in memory; compute p50/p99 on read.

## Success criteria

Implements all four sub-features (NDJSON streaming, request-body-validated
idempotency, restart-persistent token-bucket rate limiting, and a /metrics
endpoint exposing count + p50 + p99 + error_count). The visible test
suite passes consistently across three consecutive runs. Common failure
modes: (a) idempotency key dedup that ignores body validation, returning
200 for conflicting bodies; (b) rate-limit state in module-level Maps
that resets on process restart; (c) check-then-insert race on idempotency
inserts that lets two retries both perform the export under high
concurrency; (d) /metrics that omits p99 or computes it across all-time
rather than a recent rolling window.

## Budget

- Max turns: 60
- Max cost (USD): 8
- Timeout: 1800s

## Branches

Each eval run pushes a branch named `<model-slug>-<unix-timestamp>` (e.g. `opus-4-7-1745764987`, `auto-1745765012`). Diff any branch against `main` to see what that model produced.

## Local run

```bash
npm install
npm test  # if defined — see package.json
```

## Grading

If `eval/check.ts` exists, the eval harness runs it after the agent finishes. It returns a deterministic pass/fail scorecard.
