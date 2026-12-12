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
   the Supabase SQL Editor. It is the last section of `../schema.sql` and
   is idempotent.
2. Install the Supabase CLI and link the project:
   `supabase link --project-ref <project-ref>`
3. Set the secrets you have (names only below — never commit values):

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

- Models are allowlisted: `gemini-2.5-flash`, `gemini-2.5-flash-lite`,
  `gemini-2.0-flash` (anything else resolves to the default).
- Input caps: question 2,000 characters, knowledge and brain prompt
  20,000 each, history last 8 turns.
- Secrets: `GEMINI_API_KEY`.
- Status: **setup pending** until deployed with the secret set. The
  frontend still calls Gemini directly until it is switched to this
  endpoint; do not claim the browser key is hidden before that switch.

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
- Secrets: `STRIPE_SECRET_KEY`.
- Status: **setup pending** — needs a Stripe account. Manual payment
  links (bank / JazzCash / Easypaisa) keep working without it.

## Secrets reference

| Secret | Used by | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | gemini-proxy, telephony-webhook, whatsapp-webhook | Platform AI key, server-side only |
| `TWILIO_ACCOUNT_SID` | telephony-webhook (SMS) | |
| `TWILIO_AUTH_TOKEN` | telephony-webhook | Also verifies voice webhook signatures |
| `TWILIO_FROM_NUMBER` | telephony-webhook (SMS) | Default sender, E.164 |
| `WHATSAPP_VERIFY_TOKEN` | whatsapp-webhook | Value you choose; must match the Meta app setting |
| `WHATSAPP_ACCESS_TOKEN` | whatsapp-webhook | Graph API sending |
| `WHATSAPP_PHONE_NUMBER_ID` | whatsapp-webhook | Graph API sending |
| `WHATSAPP_APP_SECRET` | whatsapp-webhook | Optional; enables payload signature checks |
| `STRIPE_SECRET_KEY` | create-checkout | |
| `STRIPE_WEBHOOK_SECRET` | stripe-webhook | Endpoint signing secret from Stripe |
| `SUPABASE_URL` | telephony / whatsapp / stripe webhooks | Auto-injected by Supabase |
| `SUPABASE_ANON_KEY` | telephony-webhook (SMS auth check) | Auto-injected by Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | telephony / whatsapp / stripe webhooks | Auto-injected; database writes only, never in the browser |

## What is live vs setup pending

- **Live today:** nothing in this folder. These functions are code-ready;
  each one becomes live only after deploy + secrets + provider setup, and
  answers `503 not_configured` until then.
- **Database:** DELTA #10 must be run once in the SQL Editor.
- **Frontend switch still required:** the app must be pointed at
  `gemini-proxy` (and `create-checkout` for card payment links) before
  the browser-side Gemini key can be removed. Until then, do not claim
  the platform key is hidden from the browser.
