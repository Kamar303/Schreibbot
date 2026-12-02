-- Tower Command campaign leaderboard (v160)
-- Run once in Supabase SQL Editor AFTER supabase_arcade_car_tower_setup.sql.
-- Campaign progress remains local by default; only the explicit opt-in checkbox
-- calls arcade_record_tower_campaign_result().

create table if not exists public.arcade_tower_campaign_ranks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Spieler',
  highest_level integer not null default 1 check (highest_level between 1 and 50),
  score integer not null default 0 check (score >= 0),
  wins integer not null default 0 check (wins >= 0),
  updated_at timestamptz not null default now()
);

alter table public.arcade_tower_campaign_ranks enable row level security;
revoke all on table public.arcade_tower_campaign_ranks from public, anon, authenticated;

create or replace function public.arcade_record_tower_campaign_result(
  p_name text,
  p_level integer,
  p_points integer
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_level integer;
  v_points integer;
  v_row public.arcade_tower_campaign_ranks;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_level is null or p_level < 1 or p_level > 50 then raise exception 'INVALID_CAMPAIGN_LEVEL'; end if;
  -- The browser uses a fixed points formula. Do not accept client supplied scores.
  v_level := p_level;
  v_points := 100 + v_level * 15;
  if p_points is distinct from v_points then raise exception 'INVALID_CAMPAIGN_SCORE'; end if;
  v_name := left(regexp_replace(coalesce(p_name, 'Spieler'), '[^[:alnum:] _.-]', '', 'g'), 20);
  if btrim(v_name) = '' then v_name := 'Spieler'; end if;

  insert into public.arcade_tower_campaign_ranks(user_id, display_name, highest_level, score, wins, updated_at)
  values (v_uid, v_name, v_level, v_points, 1, now())
  on conflict (user_id) do update set
    display_name = excluded.display_name,
    highest_level = greatest(public.arcade_tower_campaign_ranks.highest_level, excluded.highest_level),
    score = greatest(public.arcade_tower_campaign_ranks.score, excluded.score),
    wins = public.arcade_tower_campaign_ranks.wins + 1,
    updated_at = now()
  returning * into v_row;

  return jsonb_build_object('ok', true, 'display_name', v_row.display_name,
    'highest_level', v_row.highest_level, 'score', v_row.score, 'wins', v_row.wins);
end;
$$;

create or replace function public.arcade_list_tower_campaign_leaderboard()
returns table(display_name text, highest_level integer, score integer, wins integer)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select r.display_name, r.highest_level, r.score, r.wins
  from public.arcade_tower_campaign_ranks r
  order by r.highest_level desc, r.score desc, r.wins desc, r.updated_at asc
  limit 25;
$$;

revoke all on function public.arcade_record_tower_campaign_result(text, integer, integer) from public, anon;
revoke all on function public.arcade_list_tower_campaign_leaderboard() from public, anon;
grant execute on function public.arcade_record_tower_campaign_result(text, integer, integer) to authenticated;
grant execute on function public.arcade_list_tower_campaign_leaderboard() to authenticated;

notify pgrst, 'reload schema';
