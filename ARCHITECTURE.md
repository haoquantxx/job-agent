# Architecture — Job Application Agent

1. **Separation of Concerns:** `src/server.js` handles HTTP traffic; `src/worker.js` runs background tailoring jobs.
2. **No Direct DB Access from API:** `src/api/routes.js` calls `src/services/*` only — never `src/db/`.
3. **AI Isolation:** All LLM calls go through `src/ai/index.js` (`openai`, `anthropic`, `gemini` switch).
4. **The Model Proposes, Code Decides:** `src/services/hard-rules.js` deterministically blocks ineligible experience/visa postings before any application is tailored.
5. **Marketing Consistency:** `public/` clones `music-migrate`'s design tokens, layout, nav, and footer.
