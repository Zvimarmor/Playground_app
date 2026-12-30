-- =========================================================
--  Migration: the rides board ("לוח טרמפים")
--  Run once on the LIVE database. Idempotent, one transaction.
--
--  31.12: the home page's ticket board is replaced by a rides board. Anyone
--  posts that they offer a ride or look for one: first name, city, which way
--  (to the party / back / both), seats, a time, a short note. Others press
--  "talk on WhatsApp".
--
--  * Phones are never in the board itself; ride_contact() gives one post's
--    phone when someone presses the button.
--  * At most 3 live posts per phone.
--  * Posts expire on 1.1.2027 at 12:00 (after the party). No cron.
--  * The poster removes their post with its token (kept in their browser);
--    an admin can remove any post.
--  * Table: RLS on, no grants; the site only goes through these functions.
--  Changes nothing else: no order, ticket, price, PIN or PayBox link. The old
--  ticket board tables (market_listings, ticket_transfers) are left as they are.
-- =========================================================

begin;

create table if not exists public.rides (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  kind         text not null check (kind in ('offer', 'seek')),
  name         text not null check (char_length(name) between 2 and 40),
  phone        text not null check (char_length(phone) <= 30),
  phone_digits text not null,
  city         text not null check (char_length(city) between 2 and 40),
  direction    text not null check (direction in ('to', 'back', 'both')),
  seats        int  not null check (seats between 1 and 8),
  ride_time    text check (char_length(ride_time) <= 30),
  note         text check (char_length(note) <= 200),
  manage_token uuid not null unique default gen_random_uuid(),
  status       text not null default 'active' check (status in ('active', 'removed')),
  expires_at   timestamptz not null default '2027-01-01 12:00:00+02'
);

create index if not exists rides_active_idx on public.rides (kind, created_at) where status = 'active';

alter table public.rides enable row level security;
revoke all on public.rides from public, anon, authenticated;

create or replace function public.rides_board()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'offer', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'name', public._first_name(r.name), 'city', r.city, 'direction', r.direction,
               'seats', r.seats, 'ride_time', r.ride_time, 'note', r.note, 'created_at', r.created_at)
             order by r.created_at desc)
      from (select * from public.rides
            where kind = 'offer' and status = 'active' and expires_at > now()
            order by created_at desc limit 300) r
    ), '[]'::jsonb),
    'seek', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'name', public._first_name(r.name), 'city', r.city, 'direction', r.direction,
               'seats', r.seats, 'ride_time', r.ride_time, 'note', r.note, 'created_at', r.created_at)
             order by r.created_at desc)
      from (select * from public.rides
            where kind = 'seek' and status = 'active' and expires_at > now()
            order by created_at desc limit 300) r
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.rides_board() from public;
grant execute on function public.rides_board() to anon, authenticated;

create or replace function public.ride_contact(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select phone_digits from public.rides
  where id = p_id and status = 'active' and expires_at > now();
$$;

revoke all on function public.ride_contact(uuid) from public;
grant execute on function public.ride_contact(uuid) to anon, authenticated;

create or replace function public.ride_create(
  p_kind      text,
  p_name      text,
  p_phone     text,
  p_city      text,
  p_direction text,
  p_seats     int,
  p_ride_time text,
  p_note      text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name   text := btrim(coalesce(p_name, ''));
  v_phone  text := btrim(coalesce(p_phone, ''));
  v_digits text := public._phone_digits(p_phone);
  v_city   text := btrim(coalesce(p_city, ''));
  v_time   text := nullif(btrim(coalesce(p_ride_time, '')), '');
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_ride   public.rides;
begin
  if p_kind is null or p_kind not in ('offer', 'seek') then
    raise exception 'נא לבחור אם מציעים או מחפשים טרמפ';
  end if;
  if char_length(v_name) not between 2 and 40 then
    raise exception 'נא למלא שם';
  end if;
  if char_length(v_phone) > 30 or char_length(v_digits) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;
  if char_length(v_city) not between 2 and 40 then
    raise exception 'נא למלא מאיפה יוצאים (או לאן חוזרים)';
  end if;
  if p_direction is null or p_direction not in ('to', 'back', 'both') then
    raise exception 'נא לבחור הלוך, חזור או שניהם';
  end if;
  if p_seats is null or p_seats not between 1 and 8 then
    raise exception 'מספר המקומות יכול להיות בין 1 ל-8';
  end if;
  if char_length(coalesce(v_time, '')) > 30 then
    raise exception 'השעה ארוכה מדי';
  end if;
  if char_length(coalesce(v_note, '')) > 200 then
    raise exception 'ההערה ארוכה מדי (עד 200 תווים)';
  end if;
  if (select count(*) from public.rides
      where phone_digits = v_digits and status = 'active' and expires_at > now()) >= 3 then
    raise exception 'יש כבר 3 מודעות פעילות עם הטלפון הזה. אפשר למחוק אחת ולפרסם שוב';
  end if;

  insert into public.rides (kind, name, phone, phone_digits, city, direction, seats, ride_time, note)
  values (p_kind, v_name, v_phone, v_digits, v_city, p_direction, p_seats, v_time, v_note)
  returning * into v_ride;

  return jsonb_build_object('id', v_ride.id, 'token', v_ride.manage_token);
end;
$$;

revoke all on function public.ride_create(text, text, text, text, text, int, text, text) from public;
grant execute on function public.ride_create(text, text, text, text, text, int, text, text) to anon, authenticated;

-- The poster removes their own post (the token is kept in their browser).
create or replace function public.ride_remove(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    update public.rides set status = 'removed'
     where manage_token = p_token::uuid and status = 'active';
  exception when invalid_text_representation then
    return false;
  end;
  return found;
end;
$$;

revoke all on function public.ride_remove(text) from public;
grant execute on function public.ride_remove(text) to anon, authenticated;

create or replace function public.admin_rides(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'created_at', r.created_at, 'kind', r.kind, 'name', r.name, 'phone', r.phone,
             'city', r.city, 'direction', r.direction, 'seats', r.seats, 'ride_time', r.ride_time,
             'note', r.note, 'status', r.status, 'expires_at', r.expires_at)
           order by r.created_at desc)
    from public.rides r
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_rides(text) from public;
grant execute on function public.admin_rides(text) to anon, authenticated;

create or replace function public.admin_remove_ride(p_pin text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  update public.rides set status = 'removed' where id = p_id and status = 'active';
end;
$$;

revoke all on function public.admin_remove_ride(text, uuid) from public;
grant execute on function public.admin_remove_ride(text, uuid) to anon, authenticated;

commit;

-- ---------- check (run separately)
-- select public.rides_board();
