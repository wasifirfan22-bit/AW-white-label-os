# AW White Label Hub — Phase 1 + 1.1 + 1.2 MVP

White-label AI agents resale platform (AW Tech ka apna platform).
Wasif platform owner hai: sellers ko yearly platform account bechta hai, sellers aage
businesses (salon, clinic, restaurant, gym...) ko AI calling agents aur website chatbots bechte hain.

## Kaise chalayein (local)

```bash
cd ~/workspace/aw_seller_platform
npm install
npm run dev        # browser mein local link khulega
npm run build      # production build check
npm run preview    # build ko local par dekhna
```

## Kya demo hai, kya asal

| Cheez | Phase 1 ki halat |
|---|---|
| Landing page + seller offer + niches | Asal UI, fee owner settings se aati hai |
| Live Demo Agent (landing) | Kaam karta hai — platform sawalon ke jawab (fee owner settings se), Salon/Clinic/Restaurant/Gym demo modes (demo prices labeled), lead Owner dashboard ki Platform Leads mein save hoti hai |
| Theme | Wasif ka rule (2026-12-06): saare dashboards simple **black & white** professional — colorful theme nahi; seller branding sirf naam + logo, shade sirf black/grey |
| Owner dashboard (fee edit, sellers activate/suspend) | Demo login, data localStorage mein |
| Seller dashboard, clients, agents, pricing, branding | Kaam karta hai, data localStorage mein |
| Guided builder (chat steps) + form builder | Dono kaam karte hain |
| Chatbot widget | Knowledge se keyword matching par jawab deta hai — LLM Phase 2 mein |
| Lead capture (naam + phone) | Kaam karta hai, Leads list mein save hota hai |
| Test call | Simulation hai, transcript ke saath — asal phone call nahi |
| Support chat (client ↔ seller) | Kaam karta hai, local demo persistence |
| API keys fields | Sirf demo storage (localStorage), kahin bheji nahi jatin |
| Supabase | Schema tayyar hai, app demo mode mein hai jab tak .env na lage |

Demo data par "Demo" tag laga hai. Koi fake price, fake testimonial ya fake "live call" claim nahi hai.

## Phase 1.1 (reference video se — dashboard walkthrough)

Video (`video_concept_notes.md` goal files mein) ke dashboard screens hamari build mein jod diye gaye hain:

| Cheez | Phase 1.1 ki halat |
|---|---|
| Industry picker (15 industries) + goal templates | Dono builders mein hai — industry chunte hi Voice Goal + Chatbot Goal bhar jata hai (edit ho sakta hai); "Let AI Suggest" local template se suggestion deta hai, koi API call nahi |
| Agent Studio fields | First Message, System Prompt (facts se banta hai, editable), personality toggle, timezone, language, LLM model (sirf setting), responsiveness slider — sab save hota hai |
| Data-collection schema | 11 fields + custom fields; widget aur test call booking par ON fields poochta hai aur lead par `collectedData` save hota hai |
| Voice picker | OpenAI/ElevenLabs tabs, search, Preview browser ki awaaz mein (asal provider voice Phase 2) |
| Draft/Publish lifecycle | Agent Draft banta hai; Publish → Active, Pause → Paused. Agents list mein type/status filters, search, calls/chats counts |
| Public test link | `#/test/<agentId>` — "AI AGENT DEMO" card, Call button se test-call simulation; prospect ko yehi link bhejna hai. Demo mode mein link usi browser mein khulta hai jahan agent bana tha |
| Connect cards | Phone Number (Phase 2 placeholder, saaf likha hai), Chatbot Embed snippet (copy), Agent Access portal link (`#/portal/<clientId>`, copy) |
| Prospects tracker | Business \| Email \| Industry \| Test Link \| Status — "Create demo agent" industry template se draft agent + test link banata hai, status "Demo Sent" ho jata hai |
| Knowledge sources | Text / URL / File (.txt/.md) sources per agent, ON/OFF toggle; chatbot enabled text/file sources se bhi jawab deta hai; URL Phase 2 mein auto-read hoga (saaf likha hai) |
| Widget settings | Size (Compact/Normal/Large), icon (Dots/Stack/Bubbles/Phone), avatar upload, monochrome shade — widget demo mein nazar aata hai |
| Sidebar sections | BUILD (AI Agents, Phone Numbers, Prospects) · MANAGE (Clients, Landing Page, Calendar, Leads) · FINANCE (Payments, Client Billing) · HELP (Help Videos, Support). Calendar bookings leads ke appointment data se aati hain; Payments manual records hain; Help Videos Phase 2 placeholder hain |
| Schema | `supabase/schema.sql` mein agents ke naye columns, `prospects`, `knowledge_sources`, `leads.collected_data` + grants/RLS jod diye gaye (schema abhi run nahi hua, file edit ki gayi hai) |

Phase 1 ka sab kuch waisa hi chalta hai: fee single-source-of-truth, black & white theme,
landing demo agent, lead capture, support chat. Asal telephony, asal LLM/voice API calls,
AI lead finder aur URL auto-read Phase 2 mein hain.

## Phase 1.2 (Wasif ke feedback par polish)

Wasif ne kaha interface bhara hua aur zyada text wala hai — Phase 1.2 mein:

| Cheez | Phase 1.2 ki halat |
|---|---|
| Landing | Minimal aur agent-forward: chhoti headline, ek line subline, Live Demo Agent hero ke center mein (greeting type hoti hui aati hai, jaise agent bol raha ho), 3 one-line steps, niches compact chips mein, fee line owner settings se. Lambi paragraphs hata di gayein — tafseel demo agent ke jawabo mein hai |
| Owner login | Public UI se bilkul gayab — sirf unlisted route `#/owner` (neeche "Owner access" dekhein) |
| Security pass | Schema audit: anon ko sirf `platform_settings` SELECT; 17/17 tables par RLS; helper functions par PUBLIC/anon execute band; code mein koi service-role/secret key nahi; `.env.example` mein sirf URL + anon key. Policy syntax theek ki gayi (CREATE POLICY command list nahi leta): `sellers_admin_write` → insert/update/delete alag policies, `support_client` → select + insert alag, har policy se pehle DROP POLICY IF EXISTS |
| Dashboards | Dohraya hua helper text kam kiya; koi feature nahi hataya |

## Phase 1.3 (English UI + AI Home + real auth/data + cinematic design + payments)

Wasif ke feedback aur live test ke baad — Phase 1.3 mein:

| Cheez | Phase 1.3 ki halat |
|---|---|
| UI language | **Professional English** poori product UI mein. Roman Urdu sirf keyword aliases mein bachta hai (chatbot matching), UI strings mein nahi |
| Landing | Cinematic hero: top bar (logo, Sound toggle, "Sign in", "Get Started" pill), "SELL AI AGENTS." / "under your own brand." headline, glowing orb + Ava greeting ("Hi, I'm Ava."), orb click se working demo chat panel khulta hai, 3 white cards hero ke neeche edge par (centre "Become a Seller" → checkout). Koi footer nahi, koi scroll-clutter nahi; mobile par stack hota hai, clipping nahi |
| Ambience + voice | Soft ambient pad (WebAudio, in-browser, default OFF) + Sound toggle; Ava English voice mein jawab deti hai (speechSynthesis, English voice); mic button (SpeechRecognition, English) jahan browser support kare |
| Pricing view | `#/pricing`: sticky white header, centred headline, ek wide split card (fee left, 12-item checklist right), BYOK + phone $5/mo / domain $1/mo infra cards, CTA band + footer |
| Checkout | `#/checkout`: split-screen 2-step funnel — Step 1 order summary + promo row + name/email/phone (invalid email par Continue band), Step 2 payment methods (Bank transfer USD pehle, Card/Stripe + PayPal Phase 2 disabled, JazzCash/Easypaisa aakhir mein, Copy buttons) + receipt upload + Submit. Confirmation screen: payment verification ke liye receive hua, approval ke baad usi email se sign up/sign in |
| Seller payment flow | Checkout submit → `payment_requests` (pending). Owner Payment Requests tab: Verify → sellers row banti hai (email + phone), seller usi email se claim karta hai; Reject → rejected + note. Verify/Reject ke baad prominent "Send WhatsApp" button (wa.me prefilled message, "WhatsApp opened [time]" — opened, delivered nahi). Fully automatic sending ke liye WhatsApp Business API + approved template chahiye = Phase 2 |
| Promo codes | Owner-managed: Generate code, manual entry, discount % (1–100) edit, active toggle, delete, usage count (payment_requests count). Checkout `validate_promo` RPC se validate karta hai; real mode khaali shuru hota hai, demo mode mein sample WELCOME10 = 10% (labeled demo) |
| Unified Sign in | Ek hi sign-in form sab ke liye ("Sign in" header se ya `#/owner` se). Role routing: platform_admins → Owner Dashboard; active seller → AI Home; suspended seller → blocked screen; client row → Client Portal; koi role nahi → "pending approval" screen. Signed-in header "Sign in" ki jagah "Dashboard" dikhata hai. Sign out owner + seller + portal headers mein hai |
| AI Home | Seller login ke baad pehli screen: "What do you want to build today?", chat input, 3 chips (Call Agent / Chatbot / Both), "New Chat", quiet "Advanced Dashboard" link, ek chhoti stats line. Chip/typing → guided builder (industry → business name → type → goal + Let AI Suggest → services → hours → first message → Create Agent → Studio). Sidebar primary: Home, AI Agents, Clients, Leads, Prospects; baaki sab "More" mein (collapsed) |
| Owner dashboard | Tabs line se: Payment Requests (pending badge, default) \| Sellers \| Platform Leads \| Promo Codes \| Settings. Sellers tab: summary line (sellers · active · clients · pending payments), clickable seller rows (clients/agents/leads counts) → seller detail (counts, clients list with business names, agents, recent leads, Suspend/Activate) → client detail (read-only: contact person/email/phone + WhatsApp/mailto, agents, leads, subscription). Contact details sirf admin RLS mein; API keys kabhi owner views mein nahi |
| Real auth + real data | Env vars hone par koi demo seed data nahi: owner settings/sellers/leads real DB se; seller clients/agents/knowledge/prospects/leads CRUD Supabase RLS se; demo-agent leads real mode mein `platform_leads` mein insert hoti hain; test links real mode mein DB se active agent load karte hain (anon policies, neeche Security dekhein). Demo fallback sirf env missing par, clearly labeled |
| Schema deltas | `supabase/schema.sql` ke aakhir mein DELTA #1, #2/#2b, #3, #3b, #3c, #3d, #3e — live DB par isi order mein run karein (sab idempotent). DELTA #2 ke direct seller/invoice public inserts DELTA #3 se hata diye gaye hain; free-text `payment_*` columns unused hain |

## Security notes (Phase 1.3)

- Public test links ke liye narrow anon policies hain: `agents_public_test` (anon select sirf `status='active'` agents), knowledge/sources anon select sirf active agents ke liye, `leads_public_insert` (anon insert sirf jab agent active ho aur seller/client match kare). Ye demo test links ke liye zaroori hain; asal live calls Phase 2 mein authenticated hongi.
- `validate_promo` security-definer RPC hai — promo codes enumerate nahi hote; sirf valid active code ka percent milta hai.
- `claim_seller_profile()` security-definer RPC: seller pehli login par sirf us row ko claim karta hai jiska email match kare aur `user_id` null ho.
- `payment-proofs` storage bucket private hai; anon sirf upload kar sakta hai, read sirf admin (signed URL se).
- Contact details (seller phone, client contacts) sirf seller-scoped + admin RLS ke neeche dikhte hain; koi public/anon policy unhe expose nahi karti.

## Owner access (sirf Wasif ke liye)

Owner dashboard ka koi button ya link app mein nahi hai — lekin ab owner **normal "Sign in"**
se bhi owner dashboard khol sakta hai: owner email/password se sign in karein, role routing
seedha Owner Dashboard par le jati hai. Unlisted route `#/owner` bhi kaam karta hai
(masalan `https://<site>/#/owner`): no session → sign-in form; admin session → owner
dashboard; non-admin session → "This account does not have owner access" + Sign out.
Demo mode mein `#/owner` Wasif ke test ke liye khulta hai, lekin UI se discover nahi hota.
Asal hifazat route chhupana nahi hai — asal hifazat **Supabase Auth + `platform_admins` RLS**
hai: sirf wahi user owner data dekh/badla sakta hai jiski row `platform_admins` mein ho
(`is_platform_admin()` pass kare). Is liye: owner password strong rakhein, Supabase Auth mein
**Confirm email ON** rakhein, aur service-role key kabhi app/chat mein na daalein.

## Fee kahan se badalti hai

**Platform Owner dashboard → Platform Settings** (owner route `#/owner` se khulta hai).
Wahan seller yearly fee, founding/discount fee + label, phone price aur domain price edit hota hai.
Landing page ki price seedha usi setting se aati hai — edit karte hi landing badal jati hai.
Seed fee $249 USD/year hai; final fee Wasif owner dashboard EDIT se rakhega. Seller/client billing sirf USD (dollar) mein hoti hai — Wasif 2026-12-12, worldwide currencies hata di gayin. Phone Numbers: naya number, purana number forwarding se, ya SIP/BYON — asal telephony Phase 2, status Setup pending.

## Wasif ke AI Studio steps (ek dafa)

1. Google AI Studio mein **naya web app** banayein.
2. Usay GitHub se connect karein — repo ka naam: `aw-white-label-hub`
   (Muse repo create nahi kar sakta, ye step Wasif ka hai — Barerah 2.0 wala hi tareeqa).
3. Repo ka naam Muse ko dein — Muse is code ko repo mein push karega.
4. Wasif AI Studio mein **Pull** karein, phir test checklist chalhayein
   (`phase1_test_checklist.md` goal files mein hai).
5. Koi build error aaye to screenshot bhejein — fix repo mein hoga, phir dobara Pull.

## Supabase steps (Phase 2 ki tayyari)

1. Supabase par **naya project** banayein (SehatPoint/Barerah se alag).
2. SQL Editor mein `supabase/schema.sql` poori run karein (tables + grants + RLS ek saath hain).
3. Auth mein apna owner user banayein, phir schema ke aakhir wali line se
   `platform_admins` mein apni UUID insert karein.
4. `.env.example` ko `.env.local` bana kar project URL + anon key daalein
   (sirf anon/publishable key — service-role key kabhi app mein nahi).
5. RLS test hamesha asal signed-in login se karein, SQL Editor se nahi.

## Phase 2 (asal system)

- Asal telephony: number connect, inbound AI call agent live (Twilio/Telnyx class + LLM + voice)
- Appointment booking action (calendar), call transfer to human, SMS follow-ups
- Usage metering (minutes/chats per client), call recordings + transcripts portal mein
- Client subscriptions + payments (pehle manual bank transfer, phir Stripe/PayPal gateway Phase 2)
- Custom domain per seller, client self-signup seller ki landing page se
- Demo-from-website: "website URL dein, 30 second mein auto demo chatbot" — website fetching + LLM chahiye; Phase 1 ka landing demo agent tayyar knowledge + business demo modes se chalta hai, URL auto-build abhi NAHI chalta (landing par ye saaf likha hai)
- API keys encrypted server-side storage (browser mein kabhi nahi)

## Phase 3 (scale)

- Outbound reminder/confirmation calls (consent wale clients)
- Review generation, analytics (call outcomes, missed-call recovery)
- n8n / webhooks UI, CRM integrations
- Affiliate program (seller dusre seller ko laye to commission)
- Seller training/playbook content + community
- Urdu/English multi-language voices, WhatsApp agent channel (hamari edge)

## Client onboarding — seller to client, end to end (Batch 4)

The client flow was broken in real mode: a client could never sign in or see a
portal, and the seller had nothing to send them. Fixed:

1. **Seller adds the client** (Clients tab) with a contact email — portal access
   is sent to that email, and the client claim matches on it.
2. **Seller sends access** from the client's "Client access" box: Copy Portal
   Link, Send on WhatsApp, or Send by Email — each carries a prepared message
   with the portal link and sign-up instructions.
3. **Client creates an account** with the same contact email and signs in.
   On first sign-in the `claim_client_profile` RPC links the client row to
   their Auth user (same pattern as the seller claim). Then Sign in routes
   them straight to their portal.
4. **Client portal** shows all their agents (status, calls, chats), a Test my
   agent link per active agent, Calls history, Leads, Billing (monthly price +
   subscription), and Support chat with the seller.
5. **Seller preview:** "Client portal" in the Clients tab (or "Open Portal" in
   Studio → Connect) opens the client's portal read-only, exactly as the
   client sees it.
6. **Prospects:** "Email demo" sends the test link by email in one tap. A
   demo agent's test link only opens once the agent is Published (Active) —
   copying the link for a Draft/Paused agent now warns about this. Prospect
   demo clients keep the prospect's email on the client row so portal access
   can be sent later.

SQL: run DELTA #4 at the end of `supabase/schema.sql` (the
`claim_client_profile` function) — idempotent, safe to re-run.

## Feature gap checklist

Har feature ka hisaab `gap_checklist.md` (goal files) mein hai —
jo cheez Phase 1 mein nahi, wo Phase 2/3 ki list mein likhi hai, gayab nahi.


## Security wave — DELTA #21 (2026-12-16)

- SQL: `supabase/delta21_gapwave.sql` (mirrored at the end of
  `supabase/schema.sql`), run AFTER delta20 in the Supabase SQL Editor,
  then redeploy the Edge Functions (gemini-proxy, create-checkout,
  stripe-webhook, whatsapp-webhook, telephony-webhook, webhook-deliver).
  Idempotent; no data deleted.
- Anon writes are capped (platform leads / leads / bookings length,
  status and source rules + hourly ceilings; public call/chat/counter
  RPCs durably capped per agent). Receipt uploads are path- and
  mime-checked (image/PDF, 10 MB). Promo uses release on reject/refund.
  Payment links hide pay details unless active, unexpired and the
  seller is live. Client subscriptions need a verified Paid invoice
  as 1:1 evidence. Custom domains are unique across sellers.
  Announcements are seller/admin-only; client usage/booking reads
  require a live seller.
- Gemini: platform key is the `GEMINI_API_KEY` Edge Function secret
  only — never a `VITE_*` browser variable (`.env.example` carries
  only the Supabase URL + anon key, and `.env*` is gitignored except
  the example). Signed-in non-sellers and expired sellers fail closed
  in gemini-proxy; the browser does not fall back to a browser key
  after `seller_expired` / `seller_key_failed` / `not_a_seller`.
- Stripe: set `STRIPE_LIVEMODE=true` in production (`false` in test)
  on stripe-webhook, or let it derive from `STRIPE_SECRET_KEY`;
  unconfigured fails closed. A verified card payment activates the
  seller in the same transaction; refunds/disputes are marked with
  an audit row for the owner to act on.
- Function rate limits are in-memory/per-isolate unless stated
  otherwise — abuse blunting, not a durable quota guarantee.
