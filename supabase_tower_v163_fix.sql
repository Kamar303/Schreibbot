-- Tower Command v163: accept variable 50-level maps and validate that the winner owns at least one tower.
-- Run after supabase_arcade_car_tower_setup.sql in the Supabase SQL editor.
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
    if jsonb_typeof(p_state->'towers') is distinct from 'array'
       or not exists (
         select 1 from jsonb_array_elements(p_state->'towers') as tower_rows(value)
         where tower_rows.value->>'owner' = p_state->>'winner'
       ) then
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


-- The leaderboard contains public display nicknames only. No account IDs or private profile data are exposed.
-- The table itself remains inaccessible; read-only access is granted through the SECURITY DEFINER RPC.
create or replace function public.arcade_list_tower_campaign_leaderboard()
returns table(display_name text, highest_level integer, score integer, wins integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.display_name, r.highest_level, r.score, r.wins
  from public.arcade_tower_campaign_ranks r
  order by r.highest_level desc, r.score desc, r.wins desc, r.updated_at asc
  limit 25;
$$;
revoke all on function public.arcade_list_tower_campaign_leaderboard() from public;
grant execute on function public.arcade_list_tower_campaign_leaderboard() to anon, authenticated;
notify pgrst, 'reload schema';
