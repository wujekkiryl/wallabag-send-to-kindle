# wallabag-send-to-kindle

A small, long-running service that periodically emails your Wallabag articles to a Kindle device.

## Overview

Tag an article `kindle` in Wallabag and this service picks it up on its next poll, downloads the EPUB export, and emails it to your Kindle address. Wallabag's tags *are* the work queue: an article tagged `kindle` is "pending," and once the email is accepted by your SMTP server the tag flips to `sent-to-kindle` (or is simply removed, if you turn that off). There's no database, no Redis, no external queue — just tags on entries and an in-memory record of the last run.

## Setup

1. In Wallabag, go to **Developer → Create a new client** to get an OAuth client id and secret.
2. Copy `.env.example` to `.env` and fill in every value.
3. Add `SMTP_FROM` to Amazon's **Approved Personal Document Email List** (*Manage Your Content and Devices → Preferences → Personal Document Settings*). **Amazon silently drops email from unapproved senders — no bounce, no error.** If nothing ever shows up on your Kindle, this is the first thing to check.
4. `docker compose up -d`

## Container image

Every push to `main`/`master` runs the test suite and, if it passes, builds and publishes an image to GitHub Container Registry at `ghcr.io/<owner>/<repo>` (see `.github/workflows/ci.yml`). Tags produced: `latest` (default branch), `<branch-name>` for other branches, `sha-<short-sha>` for every build, and the semver tag when you push a `v*` git tag.

**GitHub Container Registry packages are private by default.** For your deployment platform (Dokploy, Portainer, Coolify, plain `docker run`, Kubernetes, etc.) to pull the image, either:
- make the package public — on GitHub, go to the package's page (linked from the repo sidebar) → **Package settings** → **Change visibility** → **Public**, or
- keep it private and supply a pull credential — a GitHub Personal Access Token with `read:packages` scope, configured wherever your platform stores registry logins for `ghcr.io` (username = your GitHub username, password = the token).

Point your platform at `ghcr.io/<owner>/<repo>:latest` (or a specific `sha-`/version tag) as the image source instead of building from the Dockerfile yourself.

## Environment variables

Every variable below is a **runtime environment variable**, read from `.env` at container start. There are **no build-time arguments** and **no build-time secrets** in this project. Build-time `ARG`s are visible in image history, and baking secrets into image layers leaks them — so all secrets (`WALLABAG_PASSWORD`, `WALLABAG_CLIENT_SECRET`, `SMTP_PASSWORD`) are supplied at runtime via `env_file` (or Docker secrets, if you prefer), never at build time. BuildKit `--secret` would only matter if the build itself needed a credential — e.g. a private npm registry token — and this project has none.

| Variable | Description | Default | Required | Docker type |
|---|---|---|---|---|
| `WALLABAG_URL` | Base URL of your Wallabag instance | — | yes | runtime environment variable |
| `WALLABAG_CLIENT_ID` | OAuth client id | — | yes | runtime environment variable |
| `WALLABAG_CLIENT_SECRET` | OAuth client secret *(secret)* | — | yes | runtime environment variable |
| `WALLABAG_USERNAME` | Wallabag username | — | yes | runtime environment variable |
| `WALLABAG_PASSWORD` | Wallabag password *(secret)* | — | yes | runtime environment variable |
| `SMTP_HOST` | SMTP server host | — | yes | runtime environment variable |
| `SMTP_PORT` | SMTP port | `587` | no | runtime environment variable |
| `SMTP_SECURE` | `true` for implicit TLS (465), `false` for STARTTLS (587) | `false` | no | runtime environment variable |
| `SMTP_USER` | SMTP username | — | yes | runtime environment variable |
| `SMTP_PASSWORD` | SMTP password *(secret)* | — | yes | runtime environment variable |
| `SMTP_FROM` | Sender address — must be Amazon-approved | — | yes | runtime environment variable |
| `KINDLE_EMAIL` | Your `@kindle.com` address | — | yes | runtime environment variable |
| `SOURCE_TAG` | Tag marking articles to send | `kindle` | no | runtime environment variable |
| `SENT_TAG` | Tag to mark as sent; empty = just remove source tag | `sent-to-kindle` | no | runtime environment variable |
| `POLL_INTERVAL_MINUTES` | How often to run a tick | `15` | no | runtime environment variable |
| `MAX_ATTACHMENT_MB` | Skip EPUBs larger than this | `50` | no | runtime environment variable |
| `SEND_DELAY_MS` | Pacing delay between sends | `1000` | no | runtime environment variable |
| `APP_PORT` | Port for `/health` and `/status` | `8080` | no | runtime environment variable |
| `LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` | `info` | no | runtime environment variable |

## Endpoints

### `GET /health`

`200` if the app can currently reach and authenticate to Wallabag, `503` otherwise. Used as the Docker `HEALTHCHECK`.

```json
{ "status": "ok" }
```

### `GET /status`

In-memory monitoring payload (resets on restart). Returns `200` when `unsent` is empty, `503` when it isn't — so uptime/monitoring tools that only distinguish 2xx from non-2xx can alert on stuck articles without parsing the body.

```json
{
  "lastRun": { "startedAt": "2026-08-24T12:00:00.000Z", "finishedAt": "2026-08-24T12:00:05.000Z", "sent": 3, "failed": 1 },
  "unsent": [
    {
      "id": 42,
      "title": "Some Article",
      "url": "https://wallabag.example.com/article/42",
      "reason": "smtp_error",
      "lastError": "Invalid login: 535 5.7.8 Username and Password not accepted",
      "attempts": 2,
      "lastAttemptAt": "2026-08-24T12:00:05.000Z"
    }
  ]
}
```

## When not to use this

If you're willing to jailbreak your Kindle, [KOReader](https://koreader.rocks/)'s Wallabag plugin pulls articles directly onto the device and skips email and Amazon entirely — no approved-sender list, no SMTP, no polling delay. This tool exists for people who want to keep stock Kindle firmware and are fine with email-based delivery instead.
