-- ============================================================
-- Nexeria — Supabase schema for optional Cloud Sync
-- ============================================================
-- Run this ONCE in your Supabase project's SQL Editor:
-- Dashboard → SQL Editor → New query → paste this whole file → Run
--
-- This creates one table per data type (subjects, chapters, sessions,
-- exams, revision cycles) plus a settings/profile table, all scoped to
-- the signed-in user via Row Level Security — nobody can read or write
-- another user's rows, enforced by Postgres itself, not app code.
-- ============================================================

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_id integer,
  name text not null,
  icon text,
  color text,
  total_chapters integer default 0,
  study_time_ms bigint default 0,
  created_at timestamptz default now()
);

create table if not exists public.chapters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_id integer,
  subject_local_id integer,
  name text not null,
  difficulty text,
  status text,
  study_time_ms bigint default 0,
  created_at timestamptz default now()
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_id integer,
  subject_local_id integer,
  chapter_local_id integer,
  subject_name text,
  chapter_name text,
  duration_ms bigint,
  focus_rating integer,
  session_date date,
  created_at timestamptz default now()
);

create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_id integer,
  name text not null,
  exam_date date,
  exam_time text,
  created_at timestamptz default now()
);

create table if not exists public.revision_cycles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_id integer,
  chapter_local_id integer,
  studied_date date,
  due_date date,
  completed_date date,
  confidence integer,
  notes text,
  created_at timestamptz default now()
);

create table if not exists public.profile_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text,
  theme text,
  daily_goal_minutes integer,
  current_streak integer,
  longest_streak integer,
  xp integer,
  last_qualifying_date date,
  unlocked_badges jsonb,
  updated_at timestamptz default now()
);

-- ============================================================
-- Row Level Security — each user can only ever touch their own rows
-- ============================================================
alter table public.subjects enable row level security;
alter table public.chapters enable row level security;
alter table public.sessions enable row level security;
alter table public.exams enable row level security;
alter table public.revision_cycles enable row level security;
alter table public.profile_settings enable row level security;

create policy "Users manage their own subjects" on public.subjects
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage their own chapters" on public.chapters
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage their own sessions" on public.sessions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage their own exams" on public.exams
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage their own revision_cycles" on public.revision_cycles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage their own profile_settings" on public.profile_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- Helpful indexes
-- ============================================================
create index if not exists idx_subjects_user on public.subjects(user_id);
create index if not exists idx_chapters_user on public.chapters(user_id);
create index if not exists idx_sessions_user on public.sessions(user_id);
create index if not exists idx_exams_user on public.exams(user_id);
create index if not exists idx_revision_cycles_user on public.revision_cycles(user_id);
