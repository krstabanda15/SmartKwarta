-- SmartKwarta Supabase schema
-- Auth setup: enable Email provider in Supabase Auth. The app uses email/password only.
--
-- No migration needed for v1.1+ bill fields: bills, expenses, and income_entries are JSONB arrays.
-- Each bill object may include: billFrequency ("weekly"|"monthly"), dueDay, dueDayOfMonth,
-- paid, paidAmount (partial payments), recurring, title, amount, category.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  first_name text,
  last_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
add column if not exists first_name text;

alter table public.profiles
add column if not exists last_name text;

create table if not exists public.weekly_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_user_id text not null,
  week_start date not null,
  income numeric(12, 2) not null default 0 check (income >= 0),
  income_entries jsonb not null default '[]'::jsonb check (jsonb_typeof(income_entries) = 'array'),
  savings_goal numeric(12, 2) not null default 0 check (savings_goal >= 0),
  category_limits jsonb not null default '{}'::jsonb check (jsonb_typeof(category_limits) = 'object'),
  bills jsonb not null default '[]'::jsonb check (jsonb_typeof(bills) = 'array'),
  expenses jsonb not null default '[]'::jsonb check (jsonb_typeof(expenses) = 'array'),
  notes text not null default '',
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint weekly_budgets_user_week_unique unique (user_id, week_start)
);

alter table public.weekly_budgets
add column if not exists user_id uuid references auth.users(id) on delete cascade;

alter table public.weekly_budgets
add column if not exists device_user_id text;

alter table public.weekly_budgets
add column if not exists income_entries jsonb not null default '[]'::jsonb;

alter table public.weekly_budgets
add column if not exists savings_goal numeric(12, 2) not null default 0;

alter table public.weekly_budgets
add column if not exists category_limits jsonb not null default '{}'::jsonb;

alter table public.weekly_budgets
add column if not exists bills jsonb not null default '[]'::jsonb;

alter table public.weekly_budgets
add column if not exists expenses jsonb not null default '[]'::jsonb;

alter table public.weekly_budgets
add column if not exists notes text not null default '';

alter table public.weekly_budgets
add column if not exists onboarded boolean not null default false;

alter table public.weekly_budgets
add column if not exists created_at timestamptz not null default now();

alter table public.weekly_budgets
add column if not exists updated_at timestamptz not null default now();

create unique index if not exists weekly_budgets_user_week_unique_idx
on public.weekly_budgets (user_id, week_start);

create index if not exists weekly_budgets_user_week_start_idx
on public.weekly_budgets (user_id, week_start desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

drop trigger if exists weekly_budgets_updated_at on public.weekly_budgets;
create trigger weekly_budgets_updated_at
before update on public.weekly_budgets
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data->>'first_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data->>'last_name', '')), '')
  )
  on conflict (id) do update
  set email = excluded.email,
      first_name = coalesce(excluded.first_name, public.profiles.first_name),
      last_name = coalesce(excluded.last_name, public.profiles.last_name),
      updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.weekly_budgets enable row level security;

drop policy if exists "Users can read own profile" on public.profiles;
drop policy if exists "Users can insert own profile" on public.profiles;
drop policy if exists "Users can update own profile" on public.profiles;
drop policy if exists "Users can read own weekly budgets" on public.weekly_budgets;
drop policy if exists "Users can insert own weekly budgets" on public.weekly_budgets;
drop policy if exists "Users can update own weekly budgets" on public.weekly_budgets;
drop policy if exists "Users can delete own weekly budgets" on public.weekly_budgets;
drop policy if exists "Allow anonymous device sync" on public.weekly_budgets;

create policy "Users can read own profile"
on public.profiles
for select
to authenticated
using (auth.uid() = id);

create policy "Users can insert own profile"
on public.profiles
for insert
to authenticated
with check (auth.uid() = id);

create policy "Users can update own profile"
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

create policy "Users can read own weekly budgets"
on public.weekly_budgets
for select
to authenticated
using (auth.uid() = user_id);

create policy "Users can insert own weekly budgets"
on public.weekly_budgets
for insert
to authenticated
with check (auth.uid() = user_id);

create policy "Users can update own weekly budgets"
on public.weekly_budgets
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "Users can delete own weekly budgets"
on public.weekly_budgets
for delete
to authenticated
using (auth.uid() = user_id);
