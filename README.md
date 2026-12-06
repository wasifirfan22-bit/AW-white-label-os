# AW White Label Hub — Phase 1 + 1.1 + 1.2 MVP

White-label AI agents resale platform (Afaq / AI Can Handle model, platform AW Tech ka apna).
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

## Phase 1.1 (reference video se — AI Can Handle dashboard walkthrough)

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

## Owner access (sirf Wasif ke liye)

Owner dashboard ka koi button ya link app mein nahi hai. Wasif seedha ye route khole:

```
#/owner
```

(masalan `https://<site>/#/owner`). Demo mode mein ye route Wasif ke test ke liye
khulta hai, lekin UI se discover nahi hota. Asal hifazat route chhupana nahi hai —
asal hifazat **Supabase Auth + `platform_admins` RLS** hai: sirf wahi user owner
data dekh/badla sakta hai jiski row `platform_admins` mein ho (`is_platform_admin()`
pass kare). Is liye: owner password strong rakhein, Supabase Auth mein
**Confirm email ON** rakhein, aur service-role key kabhi app/chat mein na daalein.

## Fee kahan se badalti hai

**Platform Owner dashboard → Platform Settings** (owner route `#/owner` se khulta hai).
Wahan seller yearly fee, founding/discount fee + label, phone price aur domain price edit hota hai.
Landing page ki price seedha usi setting se aati hai — edit karte hi landing badal jati hai.
Seed fee PKR 69,900 hai (Afaq ke 99,900 se kam); final fee Wasif apne hisaab se rakhega.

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
- Client subscriptions + payments (pehle manual JazzCash/bank, phir gateway)
- Custom domain per seller, client self-signup seller ki landing page se
- Demo-from-website: Afaq-style "website URL dein, 30 second mein auto demo chatbot" — website fetching + LLM chahiye; Phase 1 ka landing demo agent tayyar knowledge + business demo modes se chalta hai, URL auto-build abhi NAHI chalta (landing par ye saaf likha hai)
- API keys encrypted server-side storage (browser mein kabhi nahi)

## Phase 3 (scale)

- Outbound reminder/confirmation calls (consent wale clients)
- Review generation, analytics (call outcomes, missed-call recovery)
- n8n / webhooks UI, CRM integrations
- Affiliate program (seller dusre seller ko laye to commission)
- Seller training/playbook content + community
- Urdu/English multi-language voices, WhatsApp agent channel (hamari edge)

## Afaq gap checklist

Har Afaq feature ka hisaab `afaq_gap_checklist.md` (goal files) mein hai —
jo cheez Phase 1 mein nahi, wo Phase 2/3 ki list mein likhi hai, gayab nahi.
