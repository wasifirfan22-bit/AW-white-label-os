# AW White Label Hub — Edge Functions (Phase 2)

Server-side functions that keep every provider key off the browser. Each
function is honest about its state: when a required secret is not set it
answers `503 { "error": "...", "code": "not_configured" }` instead of
pretending to work. Nothing in this folder is live until it is deployed,
its secrets are set, and the provider side (Twilio / Meta / Stripe) is
pointed at it.

Base URL format for every function:

```
https://<project-ref>.supabase.co/functions/v1/<function-name>
```

## Prerequisites

1. Run DELTA #10 (`seller_secrets`, `phone_setup_requests`,
   `webhook_events`, `calls.provider_call_sid` / `calls.recording_sid`) in
   the Supabase SQL Editor. The ready-to-paste file is
   `../delta10_phase2.sql` (also the last section of `../schema.sql`); it
   is idempotent, so re-running it is safe.
2. Deploy each function either from the Supabase dashboard (no CLI
   needed — see "Deploy from the dashboard" below) or with the Supabase
   CLI linked to the project:
   `supabase link --project-ref <project-ref>`
3. Set the secrets you have (names only below — never commit values).
   Dashboard: **Edge Functions → Secrets** (or Project Settings → Edge
   Functions → Secrets) → add each name/value. CLI:

   ```bash
   supabase secrets set GEMINI_API_KEY=<value>
   supabase secrets set TWILIO_ACCOUNT_SID=<value> TWILIO_AUTH_TOKEN=<value> TWILIO_FROM_NUMBER=<value>
   supabase secrets set WHATSAPP_VERIFY_TOKEN=<value> WHATSAPP_ACCESS_TOKEN=<value> WHATSAPP_PHONE_NUMBER_ID=<value> WHATSAPP_APP_SECRET=<value>
   supabase secrets set STRIPE_SECRET_KEY=<value> STRIPE_WEBHOOK_SECRET=<value>
   ```

   `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are
   injected by Supabase automatically; do not set them manually. The
   service-role key is used only inside these functions for database
   writes and must never ship to the browser.

## Deploy from the dashboard (no CLI)

Every function here is a single self-contained `index.ts` with no imports,
so it can be deployed entirely from the browser:

1. Supabase dashboard → project **AW white label hub**
   (ref `qnftoibnbvivdxkbliuw`) → **Edge Functions** → **Deploy a new
   function** → **Via Editor**.
2. Name it exactly as the folder (`gemini-proxy`, `telephony-webhook`,
   `whatsapp-webhook`, `stripe-webhook`, `create-checkout`, `webhook-deliver`, `seller-keys`, `domain-verify`), delete the
   sample code, paste the whole matching `index.ts` from this repo, and
   click **Deploy**.
3. JWT verification per function: **ON** for `gemini-proxy`,
   `create-checkout`, `webhook-deliver`, `seller-keys` and `domain-verify`; **OFF** for `telephony-webhook`, `whatsapp-webhook`
   and `stripe-webhook` (providers send no Supabase JWT; each webhook
   verifies its provider signature instead). In the dashboard this is the
   function's **Details → Enforce JWT Verification** toggle — set it
   right after the first deploy, before pointing any provider at the URL.
4. Add the secrets (step 3 under Prerequisites), then reload the app and
   check Settings → Phase 2 connections: a function only counts as live
   when its status there and a real request agree — until then it stays
   "Setup pending" / `503 not_configured`, which is the honest state.

## Functions

### gemini-proxy — server-side AI answers

`POST` with a Supabase JWT (anon or signed-in user) in `Authorization`.
The platform Gemini key (`GEMINI_API_KEY`) stays server-side; the browser
never sees it.

```bash
supabase functions deploy gemini-proxy
```

Request: `{ question, knowledge?, businessName?, model?, temperature?,
history?: [{ role: "user" | "agent", text }], brainPrompt? }`
Response: `{ text, model, source: "server" }`

- Models are allowlisted: `gemini-3.5-flash-lite`, `gemini-3.5-flash-lite`,
  `gemini-flash-lite-latest` (anything else resolves to the default).
- Input caps: question 2,000 characters, knowledge and brain prompt
  20,000 each, history last 8 turns.
- Abuse protections (the anon key is public, so any bearer can call this
  function): per-IP sliding-window rate limit of 30 requests/minute
  (`429 { code: "rate_limited" }` with a `Retry-After` header; IP from
  `cf-connecting-ip`, else the first `x-forwarded-for` entry). The limit
  is per-isolate and best-effort only — counters live in memory, reset on
  cold start, and are not shared between isolates, so it blunts casual
  quota-burning rather than guaranteeing a global cap. Total request
  body is capped at 64 KB (`413 { code: "payload_too_large" }`), checked
  from `Content-Length` before reading and again on the bytes read.
- Optional Origin allowlist: set the `ALLOWED_ORIGINS` secret/env to a
  comma-separated list of origins (for example
  `https://app.example.com,https://example.com`) and requests whose
  `Origin` is missing or not listed get `403 { code: "origin_not_allowed" }`.
  Leave it unset to allow every origin — the default, because the chat
  widget is embedded on client websites. Only set it once the platform
  site and every client site embedding the widget are listed, or those
  widgets will stop answering.
- Seller's own key (Wave 5): when the request carries a signed-in
  seller JWT (the dashboard sends the session token; public widget/demo
  visitors send the anon key) and that seller saved their own Gemini
  key via `seller-keys`, the proxy decrypts it server-side and answers
  on the seller's quota. Any failure falls back to the platform key;
  the response never says which key answered.
- Secrets: `GEMINI_API_KEY` (platform key; a seller key alone also
  works for that seller), `SELLER_SECRETS_ENCRYPTION_KEY` (needed for
  seller keys, same value as on `seller-keys`), `ALLOWED_ORIGINS`
  (optional).
- Status: **setup pending** until deployed with the secret set. The
  frontend is already proxy-first and falls back to a direct browser-key
  call only while the proxy is not responding; do not claim the browser
  key is hidden until the proxy answers on screen and the fallback key
  is removed from the build.

### telephony-webhook — Twilio voice calls + SMS

Twilio sends no Supabase JWT, so deploy without JWT verification; the
`X-Twilio-Signature` HMAC-SHA1 check is the authentication. If
`TWILIO_AUTH_TOKEN` is not set, every voice request answers
`503 not_configured` — unverified calls are never accepted.

```bash
supabase functions deploy telephony-webhook --no-verify-jwt
```

Provider setup:

- Voice webhook (HTTP POST) and status callback:
  `https://<project-ref>.supabase.co/functions/v1/telephony-webhook`
  The signature is computed over this exact URL, so configure it
  byte-for-byte with no extra query string.
- Add an active row to `phone_numbers` (`e164`, `seller_id`, `client_id`,
  `agent_id`, `status = 'active'`) for each connected number. A number
  with no live agent attached answers honestly: "This number is not set
  up yet."
- Flow: greeting (`agents.first_message`, else `agents.greeting`) →
  speech `<Gather>` → the agent answers from its knowledge via Gemini →
  repeat. Without `GEMINI_API_KEY`, or if Gemini fails, the caller hears
  an honest fallback line. Transcript turns are written to `calls` as
  they happen; duration, outcome and recording URL/SID are finalised on
  the status/recording callback (`calls.provider_call_sid` links them).

SMS: `POST .../telephony-webhook?action=sms` with a signed-in user's JWT
(verified inside the function, since JWT verification is off for Twilio)
and JSON `{ to, body, from? }`. Sends through the Twilio REST API.

Phone billing (DELTA #19 — run `supabase/delta19_phone_billing.sql`
before redeploying this function): before a call is answered the
seller's wallet balance is checked; $0 or unreadable rejects the call
with an honest hangup. On the final status callback,
`charge_call_usage` debits ceil-minutes × the owner base rate from the
seller wallet (idempotent per call) and records the client charge.
SMS is seller-only, balance-gated, debited per message before sending
and refunded idempotently if the provider rejects it. Numbers are
recorded only via `buy_number_record` after a confirmed provider
purchase (first month's rent debited in the same transaction) — the
dashboard Buy button stays "Setup pending" until a provider purchase
endpoint exists server-side.

- Secrets: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
  `TWILIO_FROM_NUMBER` (default SMS sender), `GEMINI_API_KEY` (answers).
- Status: **setup pending** — no live calls until a Twilio account,
  number and the secrets above exist.

### whatsapp-webhook — Meta WhatsApp Cloud API

```bash
supabase functions deploy whatsapp-webhook --no-verify-jwt
```

Provider setup: in the Meta app, set the webhook callback URL to
`https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook`, use the
same value as `WHATSAPP_VERIFY_TOKEN` for the verify token, and subscribe
to the `messages` field. Set the seller's number in
`seller_branding.whatsapp_number` so incoming messages resolve to a
seller.

- `GET` verification echoes `hub.challenge` only when the verify token
  matches; without the secret it answers `503 not_configured`.
- `POST` messages are always recorded in `webhook_events` (deduplicated
  by message id). When the sender resolves to one of the seller's clients,
  a `chats` row and a `leads` row (`source = 'whatsapp'`) are inserted.
- A reply is sent through the Graph API **only** when
  `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are set (Gemini
  answer from the client's agent knowledge when available, otherwise an
  honest receipt acknowledgement). Without them the message is recorded
  and the webhook still returns `200` with `reply_configured: false`.
- If `WHATSAPP_APP_SECRET` is set, `X-Hub-Signature-256` is verified.
- Secrets: `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`,
  `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` (optional,
  recommended), `GEMINI_API_KEY` (answers).
- Status: **setup pending** — needs a Meta app + WhatsApp Business number
  before any message can arrive or be answered.

### stripe-webhook — card payment confirmation

```bash
supabase functions deploy stripe-webhook --no-verify-jwt
```

Provider setup: in Stripe, add a webhook endpoint
`https://<project-ref>.supabase.co/functions/v1/stripe-webhook` listening
to `checkout.session.completed`, and store its signing secret as
`STRIPE_WEBHOOK_SECRET`. Without that secret the function answers
`503 not_configured`; with a bad signature, `400`.

On `checkout.session.completed` (signature verified, 5-minute tolerance)
the session metadata decides what was paid:

| Metadata | Effect |
| --- | --- |
| `payment_link_token` or `payment_link_id` | `payment_links`: `active` → `paid`, `method = 'card'`, reference + `paid_at` set |
| `payment_request_id` (or `client_reference_id`) | `payment_requests`: `pending` → `verified` |
| `purpose=wallet_topup` + `topup_request_id` | seller wallet credited by the request row's fixed denomination (idempotent per session), request → `paid` |

Updates only apply from the unpaid state, so replayed events cannot
double-apply. If `metadata.amount_cents` is present it must equal the
session total, otherwise nothing is marked paid. Every verified event is
recorded in `webhook_events`.

- Secrets: `STRIPE_WEBHOOK_SECRET`.
- Status: **setup pending** — needs a Stripe account + webhook endpoint.

### create-checkout — Stripe Checkout sessions (USD)

```bash
supabase functions deploy create-checkout
```

`POST` with a Supabase JWT and JSON
`{ amountCents, label?, successUrl, cancelUrl, customerEmail?, metadata? }`.
Returns `{ id, url }` — redirect the payer to `url`; card details are
entered on Stripe's hosted page and never touch this platform.

- USD only, amount capped at $0.50–$10,000 (`amountCents` 50–1,000,000).
- `successUrl` / `cancelUrl` must be https (http only for localhost),
  share one origin, and match the request `Origin` when present.
- `metadata` allowlist: `payment_link_token`, `payment_link_id`,
  `payment_request_id`, `seller_id`. `amount_cents` is added server-side
  for the webhook cross-check.
- Wallet top-up: `POST { purpose: 'wallet_topup', topupRequestId,
  successUrl, cancelUrl }` — the amount is re-derived server-side from
  the signed-in seller's pending `topup_requests` row (fixed
  denominations $10/$25/$50/$100 only); a caller-supplied amount that
  disagrees is rejected. Needs `SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` secrets.
- Secrets: `STRIPE_SECRET_KEY`.
- Status: **setup pending** — needs a Stripe account. Manual payment
  links (bank / JazzCash / Easypaisa) keep working without it.

### webhook-deliver — seller webhook live delivery

```bash
supabase functions deploy webhook-deliver
```

`POST` with a signed-in seller JWT and JSON `{ event, data }` where event
is `call_ended`, `lead_captured`, `booking_created` or `payment_paid`.
Destinations are loaded from the seller's own active `webhooks` rows in
the database — the browser can never choose a URL. Payload sent is
`{ event, created_at, data }` with secret-looking keys stripped, an
`X-AW-Event` header, and `X-AW-Signature: sha256=<HMAC>` when
`WEBHOOK_SIGNING_SECRET` is set. SSRF-guarded (public https only).
Returns an honest per-webhook summary; `attempted: 0` when nothing is
subscribed. Public-widget leads have no seller session, so those fire
only once a server-side trigger exists — the app never fakes delivery.

- Secrets: `WEBHOOK_SIGNING_SECRET` (optional, recommended).
- Status: **setup pending** until deployed; no provider account needed.

### seller-keys — seller's own Gemini key, encrypted server-side

```bash
supabase functions deploy seller-keys
```

`POST` with a signed-in seller JWT and JSON `{ action }` where action
is `status`, `set` (with `key`) or `delete`. The key is encrypted with
AES-GCM under `SELLER_SECRETS_ENCRYPTION_KEY` and stored in
`seller_secrets` (DELTA #10, service-role only). Status returns only
`{ set, updatedAt?, configured }` — a saved key is never returned to
any browser, never logged, and the seller is resolved from the JWT,
never from the request body. Without the encryption secret, `set`
answers `503 not_configured` and stores nothing (status/delete still
work, so a seller can always remove their key).

Generate the encryption secret once, keep a copy in a password manager,
and set the SAME value on `seller-keys` and `gemini-proxy`:

```bash
openssl rand -base64 32
```

Losing or rotating it only means sellers paste their key again.
Status: **setup pending** until deployed with the secret set.

### domain-verify — server-side custom-domain verification

```bash
supabase functions deploy domain-verify
```

`POST` with a signed-in seller JWT and JSON `{ action: "verify" }` (body
optional). No seller id or domain is accepted from the browser: the
seller is resolved from the JWT and the domain checked is the one saved
in `seller_branding.custom_domain`. The function looks up the
`_aw-verify.<domain>` TXT record over DNS-over-HTTPS (fixed endpoints:
`dns.google`, then `cloudflare-dns.com` on resolver error — no
caller-supplied URL is ever fetched) and, only on an exact
`aw-verify=<sellerId>` match, writes `domain_status = 'verified'` with
the service role (the delta14 guard resets any client-written
`'verified'` to `'pending'`, so this is the only path that can verify).
No match leaves the status `pending` and returns
`200 { state: "not_found", ... }`; an already-verified domain returns
`state: "already_verified"` without re-checking DNS (the TXT record may
be deleted after verification). Verified means DNS control is confirmed
and saved — page routing for the domain is a separate platform step and
is not claimed live by this function or the Settings UI.

- Rate guard: per-IP in-memory limit plus a durable minimum interval
  (30s) between checks per seller from
  `seller_branding.domain_last_checked_at` — run
  `../delta17c_domain.sql` (after delta14, idempotent) for that column;
  the function also works before the delta, with only the in-memory
  limit. The delta also guards the timestamp so a seller cannot
  backdate it.
- Secrets: none to set. `SUPABASE_URL` / `SUPABASE_ANON_KEY` /
  `SUPABASE_SERVICE_ROLE_KEY` are auto-injected.
- Frontend: Settings → Custom domain → "Check DNS record" calls this
  function first; while it is not deployed the UI falls back to a
  browser-only DNS check with honest "pending platform activation"
  copy and the status stays Pending.
- Status: **setup pending** until deployed (JWT ON) + delta17c run; no
  provider account needed.

## Secrets reference

| Secret | Used by | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | gemini-proxy, telephony-webhook, whatsapp-webhook | Platform AI key, server-side only |
| `ALLOWED_ORIGINS` | gemini-proxy | Optional comma-separated Origin allowlist; unset = allow all (widget embeds) |
| `TWILIO_ACCOUNT_SID` | telephony-webhook (SMS) | |
| `TWILIO_AUTH_TOKEN` | telephony-webhook | Also verifies voice webhook signatures |
| `TWILIO_FROM_NUMBER` | telephony-webhook (SMS) | Default sender, E.164 |
| `WHATSAPP_VERIFY_TOKEN` | whatsapp-webhook | Value you choose; must match the Meta app setting |
| `WHATSAPP_ACCESS_TOKEN` | whatsapp-webhook | Graph API sending |
| `WHATSAPP_PHONE_NUMBER_ID` | whatsapp-webhook | Graph API sending |
| `WHATSAPP_APP_SECRET` | whatsapp-webhook | Optional; enables payload signature checks |
| `STRIPE_SECRET_KEY` | create-checkout | |
| `STRIPE_WEBHOOK_SECRET` | stripe-webhook | Endpoint signing secret from Stripe |
| `WEBHOOK_SIGNING_SECRET` | webhook-deliver | Optional; signs seller webhook payloads |
| `SELLER_SECRETS_ENCRYPTION_KEY` | seller-keys, gemini-proxy | Base64 of 32 random bytes; encrypts seller keys at rest. Same value on both functions; keep a copy in a password manager |
| (none) | domain-verify | Only the auto-injected Supabase env below; run `../delta17c_domain.sql` for the durable check-interval timestamp |
| `SUPABASE_URL` | telephony / whatsapp / stripe webhooks, domain-verify | Auto-injected by Supabase |
| `SUPABASE_ANON_KEY` | telephony-webhook (SMS auth check) | Auto-injected by Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | telephony / whatsapp / stripe webhooks, domain-verify | Auto-injected; database writes only, never in the browser |

## What is live vs setup pending

- **Live today:** nothing in this folder. These functions are code-ready;
  each one becomes live only after deploy + secrets + provider setup, and
  answers `503 not_configured` until then.
- **Database:** DELTA #10 (`../delta10_phase2.sql`) must be run once in
  the SQL Editor.
- **Frontend:** already proxy-first for Gemini answers, with a direct
  browser-key fallback while the proxy is not responding. The
  browser-side Gemini key can be removed only after `gemini-proxy`
  answers on screen; until then, do not claim the platform key is hidden
  from the browser.
