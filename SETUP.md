# Setup Guide — Job Application Agent

1. Link your shared `.env` (`ln -sf ../.env .env`).
2. Run `supabase/schema.sql` in the Supabase SQL Editor.
3. Run `npm test` to verify all checks pass.
4. Run `npm run dev` (HTTP server on `http://127.0.0.1:8790`) and `npm run worker` (background worker).
