# leadta WhatsApp worker

Standalone Baileys (`baileys@7.0.0-rc14`) service. Each leadta business links its own WhatsApp by scanning a QR code: the session key is the business id. Outreach messages are queued per business and sent with a delay between them. A monthly cap counts per owner account (the leadta user who owns the business), shared across that owner's businesses. Sent, failed and replied events go back to the Next.js app as callbacks.

## Env

| Var | Default | Notes |
| --- | --- | --- |
| `WHATSAPP_WORKER_SECRET` | required | At least 32 chars. Used as the Bearer token in both directions. |
| `WHATSAPP_CALLBACK_URL` | required | Next.js endpoint that receives callbacks. |
| `PORT` | 8787 | |
| `DATA_DIR` | /data | Holds `queue.json`, `sessions/<businessId>/` (auth) and `users/<businessId>/contacts.json` (the `users` folder name is kept for compatibility; it is keyed by business id). |
| Monthly message cap | none (sent by the app) | Per owner account, shared across the owner's businesses. Nothing is fixed in the worker: the app sends the owner's effective plan cap on every session call as `limit=<n>` (see below). The month rolls over at midnight of the 1st, America/Argentina/Buenos_Aires. |
| `MIN_DELAY_S` / `MAX_DELAY_S` | 45 / 120 | Random gap between two sends from the same business. |
| `LOG_LEVEL` | warn | pino level. Baileys' own logs stay at warn unless this is set to debug or trace. |

## API

Every route except `GET /health` requires `Authorization: Bearer <secret>`. `businessId` must be 15 alphanumeric chars (else 400 `invalid_business_id`). Bodies are JSON, up to 64 KB.

Every `/sessions/...` call takes the query param `owner=<userId>` (15 alphanumeric chars, else 400 `invalid_owner`): the leadta user who owns the business. The worker stores the business -> owner binding in `queue.json` and counts the monthly cap on the owner. Without `owner` (legacy callers) the business counts on its own key.

Every `/sessions/...` call also takes `limit=<n>` (integer 0 to 1000000, else 400 `invalid_limit`): the monthly cap of the owner's plan, resolved by the app (`getPlanLimits`, custom plans included). The worker stores the last value per owner account in `queue.json` and updates it on every call. An account that never reported a limit sends nothing: its queue waits until the app reports one (fail safe, no default cap).

- `GET /health` returns `{ ok: true }`.
- `GET /sessions/:businessId` returns a `SessionState`: `{ status, qr, phone, sentThisMonth, monthlyLimit, queued }`. `sentThisMonth` is the owner account's sends this month; `queued` is the total queued across all the owner's businesses.
- `POST /sessions/:businessId/start` starts the session, or returns the existing one. It is idempotent and returns a `SessionState`.
- `DELETE /sessions/:businessId` logs out, deletes the auth, the queue and the contacts, then returns `{ status: "disconnected" }`.
- `POST /sessions/:businessId/messages` takes `{ items: [{ ref, leadId, phone, text }] }` (1 to 10 items) and returns `{ queued, duplicates, invalid: [{ ref, reason }], etaSeconds }`. It answers 409 `not_connected` when the session is not connected.

Callbacks are sent as POST requests to `WHATSAPP_CALLBACK_URL` with the same Bearer token:

- `{ type: "sent", businessId, leadId, ref, text, at }`
- `{ type: "failed", businessId, leadId, ref, reason, at }`
- `{ type: "replied", businessId, leadId, text, at }`

Callbacks queued before the upgrade still carry `userId` instead of `businessId`.

"Programados" clock: every minute the worker POSTs to `/api/scheduled/dispatch` on the same origin as `WHATSAPP_CALLBACK_URL` (same Bearer token), one call at a time. The app sends the scheduled emails and WhatsApp messages that are due.

## Deploy (VPS with Docker and nginx)

```sh
cp .env.example .env    # then set a real secret: openssl rand -hex 32
docker compose up -d --build
curl http://127.0.0.1:8787/health
```

The port is bound to `127.0.0.1` only, so put nginx with HTTPS in front of it:

```nginx
server {
  listen 443 ssl http2;
  server_name wa.example.com;
  ssl_certificate     /etc/letsencrypt/live/wa.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/wa.example.com/privkey.pem;
  client_max_body_size 64k;
  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 120s;
  }
}
```

Get the certificate with `certbot --nginx -d wa.example.com`. Then set the worker URL and the same secret in the Next.js app's environment.

Data lives in the named volume `whatsapp-data`. Back it up: losing it unlinks every business.

## Migration: sessions per user -> per business

Older data keys sessions by leadta user id. `scripts/migrate-sessions-to-business.mjs` renames `sessions/<userId>` and `users/<userId>` to the user's business id and rewrites `queue.json` (moves the queue state, binds `owners[businessId] = userId`, carries this month's send count to `accounts[userId]`). The target business is `users.active_business` if it belongs to the user, else the user's oldest business. Users with no business are skipped with a warning; they re-scan the QR after creating one. It is idempotent: dirs already named by a business id are skipped.

Stop the worker first: it flushes its state on shutdown and would overwrite the new `queue.json`. Back up the volume, then:

```sh
docker compose stop whatsapp-worker
docker compose run --rm --no-deps   -e POCKETBASE_URL=https://... -e POCKETBASE_SUPERUSER_EMAIL=... -e POCKETBASE_SUPERUSER_PASSWORD=...   whatsapp-worker node scripts/migrate-sessions-to-business.mjs --dry-run
# check the plan, run the same command without --dry-run, then:
docker compose up -d
```

`--map /data/map.json` (`{ "<userId>": "<businessId>" }`, a path inside the container) replaces the PocketBase lookup. Build the image first so it includes `scripts/`.
