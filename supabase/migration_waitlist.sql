-- =========================================================
--  Migration: a waitlist for when sales are paused
--  Run once on the LIVE database. Idempotent, one transaction.
--
--  Once the sales cap is reached the site offers a waitlist instead of the
--  order form: name, phone and exactly how many tickets. /admin lists it in
--  the order people joined, to sell to them in turn.
--
--  * waitlist table - no access for the site at all (RLS on, no policies, no
--    grants). The site only writes through join_waitlist(); only the admin PIN
--    reads it.
--  * join_waitlist(): adds an entry, or - same phone already waiting -
--    updates it and keeps its place. Returns the place in line only.
--  * admin_waitlist(), admin_set_waitlist_status(): the /admin list and its
--    statuses (waiting -> contacted -> sold, or removed).
--  * Changes to it broadcast like orders do, so /admin updates live.
--  Changes no order, ticket, receipt, price, PIN or PayBox link.
-- =========================================================

begin;

create table if not exists public.waitlist (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  name         text not null check (char_length(name) between 2 and 80),
  phone        text not null check (char_length(phone) <= 30),
  -- Digits in international form (9725...), to spot the same person twice.
  phone_digits text not null,
  tickets      int  not null check (tickets between 1 and 10),
  status       text not null default 'waiting'
               check (status in ('waiting', 'contacted', 'sold', 'removed'))
);

create index if not exists waitlist_created_at_idx on public.waitlist (created_at);
-- One live entry per phone; a sold or removed one may sign up again.
create unique index if not exists waitlist_live_phone_idx
  on public.waitlist (phone_digits) where status in ('waiting', 'contacted');

alter table public.waitlist enable row level security;
revoke all on public.waitlist from public, anon, authenticated;

drop trigger if exists waitlist_notify on public.waitlist;
create trigger waitlist_notify
  after insert or update or delete on public.waitlist
  for each statement execute function public._notify_change();

-- Place in line: live entries (waiting or contacted) that joined first, plus one.
create or replace function public._waitlist_position(p_id uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int
  from public.waitlist w, public.waitlist me
  where me.id = p_id
    and w.status in ('waiting', 'contacted')
    and (w.created_at, w.id) <= (me.created_at, me.id);
$$;

revoke all on function public._waitlist_position(uuid) from public, anon, authenticated;

create or replace function public.join_waitlist(p_name text, p_phone text, p_tickets int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name   text := btrim(coalesce(p_name, ''));
  v_phone  text := btrim(coalesce(p_phone, ''));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_entry  public.waitlist;
  v_update boolean := false;
begin
  if char_length(v_name) not between 2 and 80 then
    raise exception 'נא למלא שם מלא';
  end if;
  if char_length(v_phone) > 30 or char_length(v_digits) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;
  if p_tickets is null or p_tickets not between 1 and 10 then
    raise exception 'אפשר לבקש בין 1 ל-10 כרטיסים';
  end if;
  if v_digits like '00%' then
    v_digits := substr(v_digits, 3);
  elsif v_digits like '0%' then
    v_digits := '972' || substr(v_digits, 2);
  end if;

  select * into v_entry from public.waitlist
  where phone_digits = v_digits and status in ('waiting', 'contacted')
  for update;

  if found then
    update public.waitlist
       set name = v_name, phone = v_phone, tickets = p_tickets, updated_at = now()
     where id = v_entry.id
    returning * into v_entry;
    v_update := true;
  else
    insert into public.waitlist (name, phone, phone_digits, tickets)
    values (v_name, v_phone, v_digits, p_tickets)
    returning * into v_entry;
  end if;

  return jsonb_build_object('position', public._waitlist_position(v_entry.id),
                            'tickets', v_entry.tickets, 'updated', v_update);
end;
$$;

revoke all on function public.join_waitlist(text, text, int) from public;
grant execute on function public.join_waitlist(text, text, int) to anon, authenticated;

create or replace function public.admin_waitlist(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return (
    select coalesce(jsonb_agg(to_jsonb(w) order by w.created_at, w.id), '[]'::jsonb)
    from public.waitlist w
  );
end;
$$;

revoke all on function public.admin_waitlist(text) from public;
grant execute on function public.admin_waitlist(text) to anon, authenticated;

create or replace function public.admin_set_waitlist_status(p_pin text, p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry public.waitlist;
begin
  perform public._require_pin(p_pin, 'admin');
  if p_status not in ('waiting', 'contacted', 'sold', 'removed') then
    raise exception 'סטטוס לא תקין';
  end if;
  update public.waitlist set status = p_status, updated_at = now()
   where id = p_id
  returning * into v_entry;
  if not found then
    raise exception 'הרשומה לא נמצאה';
  end if;
  return to_jsonb(v_entry);
exception when unique_violation then
  raise exception 'למספר הזה כבר יש רישום פעיל אחר ברשימה';
end;
$$;

revoke all on function public.admin_set_waitlist_status(text, uuid, text) from public;
grant execute on function public.admin_set_waitlist_status(text, uuid, text) to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
select count(*) as entries,
       has_table_privilege('anon', 'public.waitlist', 'select') as anon_can_read
from public.waitlist;
