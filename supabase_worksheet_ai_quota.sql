-- Persistent usage limit for the optional worksheet AI correction.
-- One rolling 24-hour window per Supabase Auth user (anonymous or registered),
-- plus a project-wide ceiling to limit cost if anonymous users create new sessions.
-- Both tables are private; only the server-side Supabase secret/service-role client
-- may execute the quota RPC.

create table if not exists public.worksheet_ai_quota (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0,
  constraint worksheet_ai_quota_request_count_nonnegative check (request_count >= 0)
);

alter table public.worksheet_ai_quota enable row level security;
revoke all on table public.worksheet_ai_quota from public, anon, authenticated;

create table if not exists public.worksheet_ai_global_quota (
  quota_id smallint primary key default 1 check (quota_id = 1),
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0,
  constraint worksheet_ai_global_request_count_nonnegative check (request_count >= 0)
);

alter table public.worksheet_ai_global_quota enable row level security;
revoke all on table public.worksheet_ai_global_quota from public, anon, authenticated;

create or replace function public.consume_worksheet_ai_quota(
  p_user_id uuid,
  p_limit integer default 12,
  p_window_seconds integer default 86400
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
  v_global_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null or p_limit < 1 or p_window_seconds < 60 then
    raise exception 'Invalid worksheet AI quota arguments';
  end if;

  insert into public.worksheet_ai_quota as quota (user_id, window_started_at, request_count)
  values (p_user_id, v_now, 1)
  on conflict (user_id) do update
    set window_started_at = case
          when quota.window_started_at + make_interval(secs => p_window_seconds) <= v_now then v_now
          else quota.window_started_at
        end,
        request_count = case
          when quota.window_started_at + make_interval(secs => p_window_seconds) <= v_now then 1
          else quota.request_count + 1
        end
  returning request_count into v_count;

  if v_count > p_limit then
    return false;
  end if;

  -- A project-wide cap prevents unlimited billable requests through newly created
  -- anonymous sessions. The cap resets after the same rolling 24-hour window.
  insert into public.worksheet_ai_global_quota as global_quota (quota_id, window_started_at, request_count)
  values (1, v_now, 1)
  on conflict (quota_id) do update
    set window_started_at = case
          when global_quota.window_started_at + make_interval(secs => p_window_seconds) <= v_now then v_now
          else global_quota.window_started_at
        end,
        request_count = case
          when global_quota.window_started_at + make_interval(secs => p_window_seconds) <= v_now then 1
          else global_quota.request_count + 1
        end
  returning request_count into v_global_count;

  return v_count <= p_limit and v_global_count <= 120;
end;
$$;

revoke all on function public.consume_worksheet_ai_quota(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_worksheet_ai_quota(uuid, integer, integer) to service_role;
