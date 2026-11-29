-- =========================================================
--  Migration: manual receipts and recorded receipt failures
--  Run once in the Supabase SQL editor, AFTER migration_receipts.sql.
--  Idempotent and in one transaction. Changes no order and no receipt.
--
--  * receipts.status gains 'manual': the receipt was issued by hand in
--    SUMIT, so /admin stops asking for one and the Edge Function never
--    issues a second one.
--  * admin_record_receipt_failure(): /admin records a failed attempt itself
--    when the Edge Function could not (not deployed, unreachable, crashed,
--    timed out), so the order shows the red "manual receipt" warning.
--  * admin_set_receipt_manual(): "סמן שהופקה ידנית" and its undo.
-- =========================================================

begin;

alter table public.receipts drop constraint if exists receipts_status_check;
alter table public.receipts add constraint receipts_status_check
  check (status in ('issuing', 'issued', 'failed', 'manual'));
alter table public.receipts add column if not exists manual_at   timestamptz;
alter table public.receipts add column if not exists manual_note text;

-- Same as migration_receipts.sql, plus: a receipt marked as issued by hand
-- is final - the Edge Function gets 'done' and never talks to SUMIT.
create or replace function public.receipt_claim(p_pin text, p_order_id uuid, p_redeliver boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   public.orders;
  v_receipt public.receipts;
  v_event   text;
begin
  perform public._require_pin(p_pin, 'admin');

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ההזמנה לא נמצאה';
  end if;
  if v_order.payment_status <> 'paid' then
    raise exception 'קבלה מופקת רק להזמנה ששולמה';
  end if;
  if v_order.is_manual or v_order.total_amount <= 0 then
    raise exception 'לכרטיס הלפר / ידני אין קבלה';
  end if;

  select event_name into v_event from public.events_config order by created_at limit 1;
  select * into v_receipt from public.receipts where order_id = p_order_id for update;

  if not found then
    insert into public.receipts (order_id, status) values (p_order_id, 'issuing')
    returning * into v_receipt;
    return jsonb_build_object('action', 'issue', 'lookup', false,
                              'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
  end if;

  if v_receipt.status = 'manual' then
    return jsonb_build_object('action', 'done', 'receipt', to_jsonb(v_receipt));
  end if;

  if v_receipt.status = 'issued' then
    return jsonb_build_object(
      'action', case when p_redeliver or v_receipt.delivery_status <> 'sent' then 'deliver' else 'done' end,
      'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
  end if;

  if v_receipt.status = 'issuing' and v_receipt.claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('action', 'busy', 'receipt', to_jsonb(v_receipt));
  end if;

  update public.receipts
     set status = 'issuing', attempts = attempts + 1, claimed_at = now(), error = null, updated_at = now()
   where order_id = p_order_id
  returning * into v_receipt;
  return jsonb_build_object('action', 'issue', 'lookup', true,
                            'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
end;
$$;

revoke all on function public.receipt_claim(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.receipt_claim(text, uuid, boolean) to service_role;

-- Records why an automatic receipt did not happen, for an order with no
-- receipt row yet or one that already failed. It never touches a receipt
-- that was issued, marked manual, or is being issued right now (a call that
-- timed out on the page may still finish on the server).
create or replace function public.admin_record_receipt_failure(p_pin text, p_order_id uuid, p_error text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt public.receipts;
begin
  perform public._require_pin(p_pin, 'admin');
  if not exists (
    select 1 from public.orders
    where id = p_order_id and payment_status = 'paid' and not is_manual and total_amount > 0
  ) then
    return null;
  end if;

  insert into public.receipts (order_id, status, error)
  values (p_order_id, 'failed', left(coalesce(nullif(btrim(p_error), ''), 'שגיאה לא ידועה'), 500))
  on conflict (order_id) do update
    set error = excluded.error, updated_at = now()
    where public.receipts.status = 'failed'
  returning * into v_receipt;
  if not found then
    return null; -- issued, manual or being issued: left as it is
  end if;
  return to_jsonb(v_receipt);
end;
$$;

-- p_manual = true: the receipt was issued by hand in SUMIT (p_note can hold
-- its number). false: undo that, back to "no receipt yet".
create or replace function public.admin_set_receipt_manual(
  p_pin      text,
  p_order_id uuid,
  p_manual   boolean,
  p_note     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt public.receipts;
begin
  perform public._require_pin(p_pin, 'admin');
  perform 1 from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ההזמנה לא נמצאה';
  end if;
  select * into v_receipt from public.receipts where order_id = p_order_id for update;

  if not p_manual then
    delete from public.receipts where order_id = p_order_id and status = 'manual';
    return null;
  end if;

  if v_receipt.status = 'issued' then
    raise exception 'כבר הופקה קבלה אוטומטית להזמנה הזו';
  end if;
  if v_receipt.status = 'issuing' and v_receipt.claimed_at > now() - interval '5 minutes' then
    raise exception 'קבלה אוטומטית בהפקה כרגע - נסו שוב בעוד כמה דקות';
  end if;

  insert into public.receipts (order_id, status, manual_at, manual_note)
  values (p_order_id, 'manual', now(), left(nullif(btrim(coalesce(p_note, '')), ''), 200))
  on conflict (order_id) do update
    set status = 'manual', manual_at = now(), manual_note = excluded.manual_note, error = null, updated_at = now()
  returning * into v_receipt;
  return to_jsonb(v_receipt);
end;
$$;

grant execute on function public.admin_record_receipt_failure(text, uuid, text)        to anon, authenticated;
grant execute on function public.admin_set_receipt_manual(text, uuid, boolean, text)   to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
-- Expect one row: 4 statuses allowed, both functions present.
select
  pg_get_constraintdef(c.oid)                                                       as status_check,
  to_regprocedure('public.admin_record_receipt_failure(text, uuid, text)') is not null as has_record_failure,
  to_regprocedure('public.admin_set_receipt_manual(text, uuid, boolean, text)') is not null as has_set_manual
from pg_constraint c
where c.conname = 'receipts_status_check';
