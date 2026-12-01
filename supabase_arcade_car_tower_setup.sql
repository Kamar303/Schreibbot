-- Schreibbot Arcade: Hill Rider (Auto-Rennen) + Turm-Kommando
-- Einmalig im Supabase SQL Editor ausführen.
-- Alle Spielaktionen laufen über authentifizierte RPCs; der Browser benötigt
-- ausschließlich den bereits vorhandenen öffentlichen Supabase-Key.

create table if not exists public.arcade_game_rooms (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  game text not null check (game in ('car', 'tower')),
  host_id uuid not null references auth.users(id) on delete cascade,
  guest_id uuid references auth.users(id) on delete set null,
  host_name text not null default 'Spieler',
  guest_name text,
  is_public boolean not null default false,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  actions jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint arcade_game_rooms_distinct_players check (guest_id is null or guest_id <> host_id)
);

create index if not exists arcade_game_rooms_public_waiting_idx
  on public.arcade_game_rooms (game, is_public, status, created_at desc);
create index if not exists arcade_game_rooms_updated_idx
  on public.arcade_game_rooms (updated_at);

alter table public.arcade_game_rooms enable row level security;
revoke all on table public.arcade_game_rooms from public, anon, authenticated;

create table if not exists public.arcade_tower_ranks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Spieler',
  rank_points integer not null default 0 check (rank_points >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  updated_at timestamptz not null default now()
);
alter table public.arcade_tower_ranks enable row level security;
revoke all on table public.arcade_tower_ranks from public, anon, authenticated;

create table if not exists public.arcade_tower_game_results (
  room_code text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  won boolean not null,
  created_at timestamptz not null default now(),
  primary key (room_code, user_id)
);
alter table public.arcade_tower_game_results enable row level security;
revoke all on table public.arcade_tower_game_results from public, anon, authenticated;

-- Raum anlegen
create or replace function public.arcade_create_game_room(
  p_game text,
  p_code text,
  p_name text,
  p_is_public boolean,
  p_state jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_name text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_game not in ('car', 'tower') then raise exception 'INVALID_GAME'; end if;
  if upper(coalesce(p_code, '')) !~ '^[A-Z0-9]{6}$' then raise exception 'INVALID_ROOM_CODE'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or octet_length(p_state::text) > 60000 then raise exception 'INVALID_ROOM_STATE'; end if;
  v_name := left(regexp_replace(coalesce(p_name, 'Spieler'), '[^[:alnum:] _.-]', '', 'g'), 20);
  if btrim(v_name) = '' then v_name := 'Spieler'; end if;

  -- Alte, verwaiste Räume werden bei einer Neuanlage entfernt.
  delete from public.arcade_game_rooms where updated_at < now() - interval '48 hours';

  insert into public.arcade_game_rooms(code, game, host_id, host_name, is_public, status, state, actions)
  values (upper(p_code), p_game, v_uid, v_name, coalesce(p_is_public, false), 'waiting', p_state, '[]'::jsonb)
  returning * into v_room;

  return jsonb_build_object(
    'code', v_room.code, 'game', v_room.game, 'host_id', v_room.host_id,
    'guest_id', v_room.guest_id, 'host_name', v_room.host_name,
    'guest_name', v_room.guest_name, 'is_public', v_room.is_public,
    'status', v_room.status, 'state', v_room.state, 'actions', v_room.actions,
    'created_at', v_room.created_at, 'updated_at', v_room.updated_at
  );
end;
$$;

-- Einem offenen Raum beitreten
create or replace function public.arcade_join_game_room(
  p_game text,
  p_code text,
  p_name text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_name text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  v_name := left(regexp_replace(coalesce(p_name, 'Spieler'), '[^[:alnum:] _.-]', '', 'g'), 20);
  if btrim(v_name) = '' then v_name := 'Spieler'; end if;

  select * into v_room from public.arcade_game_rooms
    where code = upper(coalesce(p_code, '')) and game = p_game for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.host_id = v_uid or v_room.guest_id = v_uid then
    return jsonb_build_object(
      'code', v_room.code, 'game', v_room.game, 'host_id', v_room.host_id,
      'guest_id', v_room.guest_id, 'host_name', v_room.host_name,
      'guest_name', v_room.guest_name, 'is_public', v_room.is_public,
      'status', v_room.status, 'state', v_room.state, 'actions', v_room.actions,
      'created_at', v_room.created_at, 'updated_at', v_room.updated_at
    );
  end if;
  if v_room.status <> 'waiting' or v_room.guest_id is not null then raise exception 'ROOM_FULL'; end if;

  update public.arcade_game_rooms
    set guest_id = v_uid, guest_name = v_name, status = 'playing', updated_at = now()
    where code = v_room.code returning * into v_room;

  return jsonb_build_object(
    'code', v_room.code, 'game', v_room.game, 'host_id', v_room.host_id,
    'guest_id', v_room.guest_id, 'host_name', v_room.host_name,
    'guest_name', v_room.guest_name, 'is_public', v_room.is_public,
    'status', v_room.status, 'state', v_room.state, 'actions', v_room.actions,
    'created_at', v_room.created_at, 'updated_at', v_room.updated_at
  );
end;
$$;

-- Raumdaten nur für die zwei Teilnehmer lesen
create or replace function public.arcade_get_game_room(
  p_game text,
  p_code text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_room from public.arcade_game_rooms
    where code = upper(coalesce(p_code, '')) and game = p_game;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_uid <> v_room.host_id and v_uid is distinct from v_room.guest_id then raise exception 'NOT_ROOM_MEMBER'; end if;
  return jsonb_build_object(
    'code', v_room.code, 'game', v_room.game, 'host_id', v_room.host_id,
    'guest_id', v_room.guest_id, 'host_name', v_room.host_name,
    'guest_name', v_room.guest_name, 'is_public', v_room.is_public,
    'status', v_room.status, 'state', v_room.state, 'actions', v_room.actions,
    'created_at', v_room.created_at, 'updated_at', v_room.updated_at
  );
end;
$$;

-- Autorennen: Teilnehmer aktualisiert nur seine eigene Position.
create or replace function public.arcade_publish_player_state(
  p_code text,
  p_player_state jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_state jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_player_state is null or jsonb_typeof(p_player_state) <> 'object' or octet_length(p_player_state::text) > 3000 then raise exception 'INVALID_PLAYER_STATE'; end if;
  select * into v_room from public.arcade_game_rooms where code = upper(coalesce(p_code, '')) for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.game <> 'car' or v_room.status <> 'playing' then raise exception 'RACE_NOT_ACTIVE'; end if;
  if v_uid <> v_room.host_id and v_uid is distinct from v_room.guest_id then raise exception 'NOT_ROOM_MEMBER'; end if;
  v_state := jsonb_set(coalesce(v_room.state, '{}'::jsonb), '{players}', coalesce(v_room.state->'players', '{}'::jsonb), true);
  v_state := jsonb_set(v_state, array['players', v_uid::text], p_player_state, true);
  update public.arcade_game_rooms set state = v_state, updated_at = now() where code = v_room.code;
  return jsonb_build_object('ok', true);
end;
$$;

-- Turm-Kommando: Gäste schicken validierbare Spielaktionen an den Host.
create or replace function public.arcade_submit_game_action(
  p_code text,
  p_action jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_actions jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_action is null or jsonb_typeof(p_action) <> 'object' or octet_length(p_action::text) > 2000 then raise exception 'INVALID_GAME_ACTION'; end if;
  if p_action->>'type' not in ('send', 'upgrade') then raise exception 'INVALID_GAME_ACTION'; end if;
  select * into v_room from public.arcade_game_rooms where code = upper(coalesce(p_code, '')) for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.game <> 'tower' or v_room.status <> 'playing' then raise exception 'GAME_NOT_ACTIVE'; end if;
  if v_uid <> v_room.host_id and v_uid is distinct from v_room.guest_id then raise exception 'NOT_ROOM_MEMBER'; end if;
  v_actions := coalesce(v_room.actions, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'id', gen_random_uuid()::text, 'player_id', v_uid::text, 'action', p_action,
    'created_at', now()
  ));
  if jsonb_array_length(v_actions) > 200 then
    select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) into v_actions
    from jsonb_array_elements(v_actions) with ordinality as x(item, ord)
    where ord > jsonb_array_length(v_actions) - 200;
  end if;
  update public.arcade_game_rooms set actions = v_actions, updated_at = now() where code = v_room.code;
  return jsonb_build_object('ok', true);
end;
$$;

-- Nur der Host darf den autoritativen Turm-Spielstand veröffentlichen.
create or replace function public.arcade_publish_game_state(
  p_code text,
  p_state jsonb,
  p_ack_actions text[] default array[]::text[]
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_actions jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or octet_length(p_state::text) > 60000 then raise exception 'INVALID_GAME_STATE'; end if;
  select * into v_room from public.arcade_game_rooms where code = upper(coalesce(p_code, '')) for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.game <> 'tower' or v_room.status <> 'playing' then raise exception 'GAME_NOT_ACTIVE'; end if;
  if v_uid <> v_room.host_id then raise exception 'HOST_ONLY'; end if;
  select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) into v_actions
  from jsonb_array_elements(coalesce(v_room.actions, '[]'::jsonb)) with ordinality as x(item, ord)
  where not ((item->>'id') = any(coalesce(p_ack_actions, array[]::text[])));
  update public.arcade_game_rooms
    set state = p_state, actions = v_actions, updated_at = now()
    where code = v_room.code;
  return jsonb_build_object('ok', true);
end;
$$;

-- Car: erster bestätigter Spieler bei 1.000 m gewinnt. Tower: Host bestätigt den Sieger.
create or replace function public.arcade_finish_game_room(
  p_code text,
  p_state jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_distance numeric;
  v_other_id uuid;
  v_other_distance numeric;
  v_new_state jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or octet_length(p_state::text) > 60000 then raise exception 'INVALID_GAME_STATE'; end if;
  select * into v_room from public.arcade_game_rooms where code = upper(coalesce(p_code, '')) for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if v_room.status = 'finished' then return jsonb_build_object('ok', true, 'status', 'finished'); end if;
  if v_room.status <> 'playing' then raise exception 'GAME_NOT_ACTIVE'; end if;
  if v_uid <> v_room.host_id and v_uid is distinct from v_room.guest_id then raise exception 'NOT_ROOM_MEMBER'; end if;

  if v_room.game = 'car' then
    if p_state->>'winner_id' is distinct from v_uid::text then raise exception 'INVALID_RACE_WINNER'; end if;
    v_distance := coalesce((v_room.state #>> array['players', v_uid::text, 'distance'])::numeric, 0);
    if v_distance < 1000 then raise exception 'RACE_DISTANCE_NOT_REACHED'; end if;
    v_other_id := case when v_uid = v_room.host_id then v_room.guest_id else v_room.host_id end;
    v_other_distance := case when v_other_id is null then 0 else coalesce((v_room.state #>> array['players', v_other_id::text, 'distance'])::numeric, 0) end;
    if v_other_distance >= 1000 then raise exception 'OPPONENT_ALREADY_FINISHED'; end if;
  elsif v_room.game = 'tower' then
    if v_uid <> v_room.host_id then raise exception 'HOST_ONLY'; end if;
    if coalesce(p_state->>'status', '') <> 'finished' or coalesce(p_state->>'winner', '') not in ('p1', 'p2') then raise exception 'INVALID_TOWER_RESULT'; end if;
    if (p_state->>'winner' = 'p1' and p_state #>> '{towers,4,owner}' is distinct from 'p1')
       or (p_state->>'winner' = 'p2' and p_state #>> '{towers,0,owner}' is distinct from 'p2') then
      raise exception 'INVALID_TOWER_WINNER';
    end if;
  else
    raise exception 'INVALID_GAME';
  end if;

  v_new_state := coalesce(v_room.state, '{}'::jsonb) || p_state;
  update public.arcade_game_rooms set status = 'finished', state = v_new_state, updated_at = now() where code = v_room.code;
  return jsonb_build_object('ok', true, 'status', 'finished');
end;
$$;

-- Lobby verlassen: Host schließt den Raum, Gast macht ihn wieder frei.
create or replace function public.arcade_leave_game_room(p_code text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_room from public.arcade_game_rooms where code = upper(coalesce(p_code, '')) for update;
  if not found then return jsonb_build_object('ok', true); end if;
  if v_uid = v_room.host_id then
    delete from public.arcade_game_rooms where code = v_room.code;
  elsif v_uid = v_room.guest_id then
    update public.arcade_game_rooms set guest_id = null, guest_name = null, is_public = false,
      status = 'waiting', state = '{}'::jsonb, actions = '[]'::jsonb, updated_at = now()
      where code = v_room.code;
  else
    raise exception 'NOT_ROOM_MEMBER';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Öffentliche Lobby-Liste; nur offene, nicht volle Räume werden angezeigt.
create or replace function public.arcade_list_public_game_rooms(p_game text)
returns table(code text, game text, host_name text, player_count integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_game not in ('car', 'tower') then raise exception 'INVALID_GAME'; end if;
  return query
    select r.code, r.game, r.host_name, 1::integer, r.created_at
    from public.arcade_game_rooms r
    where r.game = p_game and r.is_public = true and r.status = 'waiting'
      and r.guest_id is null and r.updated_at > now() - interval '48 hours'
    order by r.created_at desc limit 30;
end;
$$;

-- Ranglistenpunkte für Turm-Kommando.
create or replace function public.arcade_record_tower_result(p_code text, p_name text, p_won boolean)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.arcade_game_rooms;
  v_name text;
  v_row public.arcade_tower_ranks;
  v_actual_won boolean;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_room from public.arcade_game_rooms
    where code = upper(coalesce(p_code, '')) for update;
  if not found or v_room.game <> 'tower' or v_room.status <> 'finished' then raise exception 'TOWER_RESULT_NOT_FINISHED'; end if;
  if v_uid <> v_room.host_id and v_uid is distinct from v_room.guest_id then raise exception 'NOT_ROOM_MEMBER'; end if;
  v_actual_won := (v_uid = v_room.host_id and v_room.state->>'winner' = 'p1')
    or (v_uid = v_room.guest_id and v_room.state->>'winner' = 'p2');
  if coalesce(p_won, false) <> v_actual_won then raise exception 'INVALID_TOWER_RESULT'; end if;

  -- A player can only submit a result once per room.
  insert into public.arcade_tower_game_results(room_code, user_id, won)
  values (v_room.code, v_uid, v_actual_won)
  on conflict (room_code, user_id) do nothing;
  if not found then
    select * into v_row from public.arcade_tower_ranks where user_id = v_uid;
    return jsonb_build_object('ok', true, 'duplicate', true,
      'display_name', coalesce(v_row.display_name, 'Spieler'),
      'rank_points', coalesce(v_row.rank_points, 0), 'wins', coalesce(v_row.wins, 0),
      'losses', coalesce(v_row.losses, 0));
  end if;

  v_name := left(regexp_replace(coalesce(p_name, 'Spieler'), '[^[:alnum:] _.-]', '', 'g'), 20);
  if btrim(v_name) = '' then v_name := 'Spieler'; end if;
  insert into public.arcade_tower_ranks(user_id, display_name, rank_points, wins, losses, updated_at)
  values (v_uid, v_name, case when v_actual_won then 25 else 0 end,
          case when v_actual_won then 1 else 0 end,
          case when v_actual_won then 0 else 1 end, now())
  on conflict (user_id) do update set
    display_name = excluded.display_name,
    rank_points = greatest(0, public.arcade_tower_ranks.rank_points + case when v_actual_won then 25 else -10 end),
    wins = public.arcade_tower_ranks.wins + case when v_actual_won then 1 else 0 end,
    losses = public.arcade_tower_ranks.losses + case when v_actual_won then 0 else 1 end,
    updated_at = now()
  returning * into v_row;
  return jsonb_build_object('ok', true, 'display_name', v_row.display_name,
    'rank_points', v_row.rank_points, 'wins', v_row.wins, 'losses', v_row.losses);
end;
$$;

create or replace function public.arcade_list_tower_leaderboard()
returns table(display_name text, rank_points integer, wins integer, rank_name text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.display_name, r.rank_points, r.wins,
    case when r.rank_points >= 1400 then 'Marshal'
         when r.rank_points >= 1000 then 'Captain'
         when r.rank_points >= 700 then 'Lieutenant'
         when r.rank_points >= 450 then 'Sergeant'
         when r.rank_points >= 250 then 'Corporal'
         when r.rank_points >= 100 then 'Private'
         else 'Recruit' end as rank_name
  from public.arcade_tower_ranks r
  order by r.rank_points desc, r.wins desc, r.updated_at asc
  limit 20;
$$;

-- Keine direkten Tabellenzugriffe. Ausschließlich die folgenden RPCs freigeben.
revoke all on function public.arcade_create_game_room(text, text, text, boolean, jsonb) from public, anon;
revoke all on function public.arcade_join_game_room(text, text, text) from public, anon;
revoke all on function public.arcade_get_game_room(text, text) from public, anon;
revoke all on function public.arcade_publish_player_state(text, jsonb) from public, anon;
revoke all on function public.arcade_submit_game_action(text, jsonb) from public, anon;
revoke all on function public.arcade_publish_game_state(text, jsonb, text[]) from public, anon;
revoke all on function public.arcade_finish_game_room(text, jsonb) from public, anon;
revoke all on function public.arcade_leave_game_room(text) from public, anon;
revoke all on function public.arcade_list_public_game_rooms(text) from public, anon;
revoke all on function public.arcade_record_tower_result(text, text, boolean) from public, anon;
revoke all on function public.arcade_list_tower_leaderboard() from public, anon;

grant execute on function public.arcade_create_game_room(text, text, text, boolean, jsonb) to authenticated;
grant execute on function public.arcade_join_game_room(text, text, text) to authenticated;
grant execute on function public.arcade_get_game_room(text, text) to authenticated;
grant execute on function public.arcade_publish_player_state(text, jsonb) to authenticated;
grant execute on function public.arcade_submit_game_action(text, jsonb) to authenticated;
grant execute on function public.arcade_publish_game_state(text, jsonb, text[]) to authenticated;
grant execute on function public.arcade_finish_game_room(text, jsonb) to authenticated;
grant execute on function public.arcade_leave_game_room(text) to authenticated;
grant execute on function public.arcade_list_public_game_rooms(text) to authenticated;
grant execute on function public.arcade_record_tower_result(text, text, boolean) to authenticated;
grant execute on function public.arcade_list_tower_leaderboard() to authenticated;

notify pgrst, 'reload schema';
