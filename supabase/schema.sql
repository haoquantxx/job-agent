-- Job Application Agent Supabase Schema (RLS enabled & forced on all user tables)

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  degree text,
  years_experience integer not null default 0,
  needs_visa_sponsorship boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text,
  stripe_subscription_id text,
  status text not null default 'inactive',
  updated_at timestamptz not null default now()
);

create table if not exists public.job_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_title text not null,
  company text not null,
  tier integer not null check (tier in (1, 2, 3)),
  status text not null default 'draft',
  resume_text text,
  cover_letter_text text,
  created_at timestamptz not null default now()
);

create table if not exists public.agent_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_type text not null default 'tailor_application',
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bug_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  title text not null,
  description text not null,
  page text not null default '/dashboard.html',
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.profiles force row level security;
alter table public.subscriptions enable row level security;
alter table public.subscriptions force row level security;
alter table public.job_applications enable row level security;
alter table public.job_applications force row level security;
alter table public.agent_jobs enable row level security;
alter table public.agent_jobs force row level security;
alter table public.bug_reports enable row level security;
alter table public.bug_reports force row level security;

create policy "profiles_own_all" on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "subscriptions_own_select" on public.subscriptions for select using (auth.uid() = user_id);
create policy "job_applications_own_all" on public.job_applications for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "agent_jobs_own_all" on public.agent_jobs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "bug_reports_own_insert" on public.bug_reports for insert with check (auth.uid() = user_id or user_id is null);
create policy "bug_reports_own_select" on public.bug_reports for select using (auth.uid() = user_id);
