# API Routes — Job Application Agent

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Server, Supabase, Stripe, and AI configuration status |
| `POST` | `/api/transcript/match` | Map transcript courses -> verified skills, run hard-rule gate, return Tier 1/2/3 matches + blocked list |
| `POST` | `/api/tailor` | Generate an honest per-job tailored resume & cover letter (blocked with 422 if hard rules fail) |
| `GET` | `/api/jobs` | List background tailoring jobs |
| `POST` | `/api/jobs` | Enqueue a background tailoring job for `src/worker.js` |
| `GET` | `/api/billing/status` | Check paid subscription status in Supabase `subscriptions` |
| `POST` | `/api/billing/checkout` | Create a Stripe Checkout session |
| `POST` | `/api/billing/webhook` | Receive Stripe webhooks and persist subscription status |
| `POST` | `/api/bugs` | Submit a dashboard bug report |
| `POST` | `/api/chat` | Ask the AI Support Chatbot (`src/ai/index.js`) |
