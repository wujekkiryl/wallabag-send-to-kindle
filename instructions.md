# Wallabag → Kindle sender — build spec

Build a lightweight, long-running Node.js/TypeScript service, packaged as a single Docker
container, that periodically emails Wallabag articles tagged for Kindle to a Kindle device.
**Wallabag tags are the work queue** — no database, no Redis, no external queue.

## Tech constraints

- Node 22 LTS, TypeScript in `strict` mode.
- **Minimal dependencies.** Runtime dep should be only `nodemailer`. Use built-in `fetch`
  for the Wallabag API, built-in `node:http` for the endpoints, and `setTimeout` for
  scheduling. Do **not** add Express, axios, node-cron, or any queue/job library.
- Long-lived process that schedules itself. Runs as a **non-root** user in the container.

## Core flow (one "tick", repeated on an interval)

1. Ensure a valid Wallabag OAuth access token (see **Auth**).
2. Fetch all entries carrying `SOURCE_TAG` (default `kindle`), following pagination.
3. For each entry, **in sequence, each wrapped in its own try/catch** so one failure never
   aborts the tick:
   1. Download the EPUB: `GET /api/entries/{id}/export.epub` (Bearer auth).
   2. If it exceeds `MAX_ATTACHMENT_MB` (default 50), skip and record it as unsent with
      reason `too_large`.
   3. Email it to `KINDLE_EMAIL` via SMTP as an attachment.
   4. **Only after SMTP accepts the message**, mark the entry done (see **Tagging**).
   5. On any failure, leave `SOURCE_TAG` in place (so it retries next tick) and record it in
      the in-memory unsent store with the error.
   6. Wait `SEND_DELAY_MS` (default 1000) between sends for pacing.
4. Record a last-run summary: `{ startedAt, finishedAt, sent, failed }`.
5. Schedule the next tick with `setTimeout` **after** the current tick fully completes
   (never `setInterval`), guarded by an in-flight lock so ticks can never overlap.

## Auth — the reliability-critical part

- OAuth2 password grant: `POST {WALLABAG_URL}/oauth/v2/token` with `client_id`,
  `client_secret`, `username`, `password` → `access_token`, `refresh_token`, `expires_in`.
- Cache the token. Refresh **proactively** before expiry, and also transparently retry once
  on a `401` by refreshing. If the refresh token is rejected, fall back to a full re-auth.
- This must survive long uptimes and Wallabag restarts. (This is what killed the older glue
  tools — treat it as the core surface, not an afterthought.)

## Tagging — the queue mechanics

- On success:
  - If `SENT_TAG` is non-empty (default `sent-to-kindle`): add `SENT_TAG`, then remove `SOURCE_TAG`.
  - If `SENT_TAG` is empty: just remove `SOURCE_TAG`.
- Add tag: `POST /api/entries/{entry}/tags` with body `{ "tags": "<label>" }`.
- Remove tag needs the tag's **id on that entry** — read it from the entry's `tags[]`, then
  `DELETE /api/entries/{entry}/tags/{tagId}`.
- List by tag: `GET /api/entries.json?tags=<label>&page=<n>&perPage=<n>`.
- Verify exact request/response shapes against the Wallabag API docs and the running instance.

## HTTP endpoints (built-in `node:http`, on `APP_PORT`, default 8080)

- `GET /health` — `200 {"status":"ok"}` if the app can currently reach and authenticate to
  Wallabag, else `503`. Used as the Docker `HEALTHCHECK`.
- `GET /status` — JSON monitoring payload, state held **in memory** (reset on restart is fine):
  ```json
  {
    "lastRun": { "startedAt": "...", "finishedAt": "...", "sent": 3, "failed": 1 },
    "unsent": [
      { "id": 42, "title": "...", "url": "...", "reason": "smtp_error",
        "attempts": 2, "lastAttemptAt": "..." }
    ]
  }
  ```

## Configuration — all via `.env` (runtime only)

| Variable | Description | Default | Required |
|---|---|---|---|
| `WALLABAG_URL` | Base URL of your Wallabag instance | — | yes |
| `WALLABAG_CLIENT_ID` | OAuth client id | — | yes |
| `WALLABAG_CLIENT_SECRET` | OAuth client secret *(secret)* | — | yes |
| `WALLABAG_USERNAME` | Wallabag username | — | yes |
| `WALLABAG_PASSWORD` | Wallabag password *(secret)* | — | yes |
| `SMTP_HOST` | SMTP server host | — | yes |
| `SMTP_PORT` | SMTP port | `587` | no |
| `SMTP_SECURE` | `true` for implicit TLS (465), `false` for STARTTLS (587) | `false` | no |
| `SMTP_USER` | SMTP username | — | yes |
| `SMTP_PASSWORD` | SMTP password *(secret)* | — | yes |
| `SMTP_FROM` | Sender address — must be Amazon-approved | — | yes |
| `KINDLE_EMAIL` | Your `@kindle.com` address | — | yes |
| `SOURCE_TAG` | Tag marking articles to send | `kindle` | no |
| `SENT_TAG` | Tag to mark as sent; empty = just remove source tag | `sent-to-kindle` | no |
| `POLL_INTERVAL_MINUTES` | How often to run a tick | `15` | no |
| `MAX_ATTACHMENT_MB` | Skip EPUBs larger than this | `50` | no |
| `SEND_DELAY_MS` | Pacing delay between sends | `1000` | no |
| `APP_PORT` | Port for `/health` and `/status` | `8080` | no |
| `LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` | `info` | no |

## Robustness requirements

- **Fail fast on startup:** validate all required env vars; on missing/malformed values print
  a clear list of what's wrong and exit non-zero.
- One `try/catch` per article — a single bad article never kills the tick.
- **Never log secrets** — redact passwords and tokens.
- Structured, timestamped logs: one line per article outcome, one per run summary.

## Deliverables

- `src/` split into: `config.ts` (load + validate), `wallabag.ts` (client + auth/refresh),
  `mailer.ts`, `processor.ts` (the tick), `scheduler.ts`, `status.ts` (in-memory store),
  `server.ts` (endpoints), `index.ts` (bootstrap: validate → start server → start scheduler).
- `Dockerfile` — multi-stage (build → slim `node:22-alpine` runtime), non-root user,
  `HEALTHCHECK` hitting `/health`.
- `docker-compose.yml` — `env_file: .env`, `restart: unless-stopped`, publish `APP_PORT`.
- `.env.example`, `.dockerignore`, `package.json`, `tsconfig.json` (strict).
- `README.md` — see below.

## README requirements

1. **Overview** + the tag-queue model in 2–3 sentences.
2. **Setup:**
   1. In Wallabag, go to *Developer → Create a new client* to get the client id/secret.
   2. Copy `.env.example` → `.env` and fill it in.
   3. Add `SMTP_FROM` to Amazon's **Approved Personal Document Email List**
      (*Manage Your Content and Devices → Preferences → Personal Document Settings*).
      Amazon **silently drops** email from unapproved senders with no bounce, so if nothing
      arrives, check this first.
   4. `docker compose up -d`.
3. **Environment variable reference** — a table with a **Docker type** column. State clearly:
   > Every variable in this project is a **runtime environment variable**. There are **no
   > build-time arguments** and **no build-time secrets**. Build-time `ARG`s are visible in
   > image history, and baking secrets into image layers leaks them — so all secrets
   > (`WALLABAG_PASSWORD`, `WALLABAG_CLIENT_SECRET`, `SMTP_PASSWORD`) must be supplied at
   > runtime via `env_file` or Docker secrets, never at build time. Build-time secrets
   > (BuildKit `--secret`) would only apply if the build itself needed a credential (e.g. a
   > private npm registry token) — this project has none.
4. **Endpoints** — document `/health` and `/status` with example responses.
5. **When not to use this** — a short honest note: if you're willing to jailbreak your Kindle,
   KOReader's Wallabag plugin pulls articles directly and skips email/Amazon entirely. This
   tool is for people who want stock firmware and email delivery.