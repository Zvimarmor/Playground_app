-- =========================================================
--  Migration: who got the venue-change message
--  Run once on the LIVE database. Idempotent, one transaction.
--
--  /admin/notify lists every phone on a ticket and opens WhatsApp with the
--  message typed in; a person taps send. notify_sent remembers which phones
--  were sent to (by local digits, e.g. 0521234567), so several admins can
--  share the list without anyone getting it twice. Admin PIN only.
--  Changes no order or ticket.
-- =========================================================

begin;

create table if not exists public.notify_sent (
  phone_digits text primary key check (phone_digits ~ '^\d{9,15}$'),
  sent_at      timestamptz not null default now()
);

alter table public.notify_sent enable row level security;
revoke all on public.notify_sent from public, anon, authenticated;

create or replace function public.admin_notify_sent(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return (select coalesce(jsonb_object_agg(phone_digits, sent_at), '{}'::jsonb) from public.notify_sent);
end;
$$;

create or replace function public.admin_mark_notified(p_pin text, p_phone_digits text, p_sent boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  if p_sent then
    insert into public.notify_sent (phone_digits) values (p_phone_digits)
    on conflict (phone_digits) do nothing;
  else
    delete from public.notify_sent where phone_digits = p_phone_digits;
  end if;
end;
$$;

revoke all on function public.admin_notify_sent(text) from public;
revoke all on function public.admin_mark_notified(text, text, boolean) from public;
grant execute on function public.admin_notify_sent(text) to anon, authenticated;
grant execute on function public.admin_mark_notified(text, text, boolean) to anon, authenticated;

commit;
