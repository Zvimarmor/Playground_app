-- =========================================================
--  Migration: a credit receipt (קבלת זיכוי) when a paid order is cancelled
--  Run once on the LIVE database, AFTER migration_receipts.sql,
--  migration_receipts_manual.sql and migration_email_delivery.sql.
--  Idempotent and in one transaction. Changes no order and no receipt.
--
--  * receipts gets credit_* columns: the SUMIT cancellation document that
--    reverses the order's receipt, and how it reached the buyer.
--  * set_order_status(): cancelling a paid order whose receipt was issued
--    (or may have been - a failed / stuck attempt) marks a credit as due
--    (credit_status = 'pending'). /admin then asks the issue-receipt Edge
--    Function to issue it. Orders cancelled before this migration keep
--    credit_status null and never get an automatic credit.
--  * credit_claim(): like receipt_claim(), hands the Edge Function at most
--    one credit attempt at a time, so an order is never credited twice.
--  * admin_record_credit_failure() / admin_set_credit_manual(): the red
--    warning when the function could not run, and "הופק ידנית".
-- =========================================================

begin;

alter table public.receipts add column if not exists credit_status text;
alter table public.receipts drop constraint if exists receipts_credit_status_check;
alter table public.receipts add constraint receipts_credit_status_check
  -- none: the order turned out to have no receipt in SUMIT, so nothing to credit
  check (credit_status in ('pending', 'issuing', 'issued', 'failed', 'manual', 'none'));
alter table public.receipts add column if not exists credit_attempts         int not null default 0;
alter table public.receipts add column if not exists credit_first_claimed_at timestamptz;
alter table public.receipts add column if not exists credit_claimed_at       timestamptz;
alter table public.receipts add column if not exists credit_document_id      bigint;
alter table public.receipts add column if not exists credit_document_number  bigint;
alter table public.receipts add column if not exists credit_download_url     text;
alter table public.receipts add column if not exists credit_error            text;
alter table public.receipts add column if not exists credit_delivery_status  text;
alter table public.receipts drop constraint if exists receipts_credit_delivery_status_check;
alter table public.receipts add constraint receipts_credit_delivery_status_check
  check (credit_delivery_status in ('sent', 'failed', 'manual'));
alter table public.receipts add column if not exists credit_delivery_error   text;
alter table public.receipts add column if not exists credit_delivered_at     timestamptz;
alter table public.receipts add column if not exists credit_manual_at        timestamptz;

-- ---------- cancelling marks a credit as due --------------------------------

create or replace function public.set_order_status(p_pin text, p_order_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   public.orders;
  v_receipt public.receipts;
begin
  perform public._require_pin(p_pin, 'admin');
  if p_status not in ('paid', 'cancelled') then
    raise exception 'סטטוס לא תקין';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ההזמנה לא נמצאה';
  end if;
  if v_order.payment_status = 'cancelled' then
    raise exception 'לא ניתן לשנות הזמנה שבוטלה';
  end if;

  if p_status = 'cancelled' and v_order.payment_status = 'paid' then
    select * into v_receipt from public.receipts where order_id = p_order_id for update;
    if found then
      -- Wait for a receipt being issued right now, or it would land after
      -- the cancellation with nothing to credit it.
      if v_receipt.status = 'issuing' and v_receipt.claimed_at > now() - interval '5 minutes' then
        raise exception 'הקבלה של ההזמנה הזו בהפקה כרגע - נסו לבטל שוב בעוד דקה';
      end if;
      -- issued: credit it. failed / stuck: it may exist in SUMIT anyway; the
      -- Edge Function looks, and credits it only if it is there.
      -- manual (issued by hand): credited by hand too.
      if v_receipt.status in ('issued', 'failed', 'issuing') then
        update public.receipts
           set credit_status = 'pending', credit_error = null, updated_at = now()
         where order_id = p_order_id;
      end if;
    end if;
  end if;

  update public.orders set payment_status = p_status where id = p_order_id
  returning * into v_order;
  return to_jsonb(v_order);
end;
$$;

-- ---------- credit_claim: Edge Function only ---------------------------------

create or replace function public.credit_claim(p_pin text, p_order_id uuid, p_redeliver boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   public.orders;
  v_receipt public.receipts;
  v_event   text;
  v_lookup  boolean;
begin
  perform public._require_pin(p_pin, 'admin');

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ההזמנה לא נמצאה';
  end if;
  if v_order.payment_status <> 'cancelled' then
    raise exception 'זיכוי מופק רק להזמנה שבוטלה';
  end if;

  select * into v_receipt from public.receipts where order_id = p_order_id for update;
  if not found or v_receipt.credit_status is null then
    raise exception 'אין זיכוי אוטומטי להזמנה הזו';
  end if;

  select event_name into v_event from public.events_config order by created_at limit 1;

  if v_receipt.credit_status in ('manual', 'none') then
    return jsonb_build_object('action', 'done', 'receipt', to_jsonb(v_receipt));
  end if;

  if v_receipt.credit_status = 'issued' then
    return jsonb_build_object(
      'action', case when p_redeliver or coalesce(v_receipt.credit_delivery_status, 'failed') = 'failed'
                     then 'deliver' else 'done' end,
      'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
  end if;

  if v_receipt.credit_status = 'issuing' and v_receipt.credit_claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('action', 'busy', 'receipt', to_jsonb(v_receipt));
  end if;

  -- An earlier attempt may have reached SUMIT; the function looks first.
  v_lookup := v_receipt.credit_attempts > 0;
  update public.receipts
     set credit_status = 'issuing',
         credit_attempts = credit_attempts + 1,
         credit_first_claimed_at = coalesce(credit_first_claimed_at, now()),
         credit_claimed_at = now(),
         credit_error = null,
         updated_at = now()
   where order_id = p_order_id
  returning * into v_receipt;
  return jsonb_build_object('action', 'credit', 'lookup', v_lookup,
                            'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
end;
$$;

revoke all on function public.credit_claim(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.credit_claim(text, uuid, boolean) to service_role;

-- ---------- /admin: failure note and "issued by hand" ------------------------

-- When the Edge Function could not record a failure itself. Never touches a
-- credit that was issued, marked manual, or is being issued right now.
create or replace function public.admin_record_credit_failure(p_pin text, p_order_id uuid, p_error text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt public.receipts;
begin
  perform public._require_pin(p_pin, 'admin');
  update public.receipts
     set credit_status = 'failed',
         credit_error = left(coalesce(nullif(btrim(p_error), ''), 'שגיאה לא ידועה'), 500),
         updated_at = now()
   where order_id = p_order_id and credit_status in ('pending', 'failed')
  returning * into v_receipt;
  if not found then
    return null;
  end if;
  return to_jsonb(v_receipt);
end;
$$;

-- p_manual = true: the credit was issued by hand in SUMIT. false: undo that.
create or replace function public.admin_set_credit_manual(p_pin text, p_order_id uuid, p_manual boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_receipt public.receipts;
begin
  perform public._require_pin(p_pin, 'admin');
  select * into v_receipt from public.receipts where order_id = p_order_id for update;
  if not found or v_receipt.credit_status is null then
    raise exception 'אין זיכוי אוטומטי להזמנה הזו';
  end if;

  if not p_manual then
    update public.receipts
       set credit_status = 'failed', credit_manual_at = null,
           credit_error = 'הסימון "הופק ידנית" בוטל', updated_at = now()
     where order_id = p_order_id and credit_status = 'manual'
    returning * into v_receipt;
    return to_jsonb(v_receipt);
  end if;

  if v_receipt.credit_status = 'issued' then
    raise exception 'כבר הופק זיכוי אוטומטי להזמנה הזו';
  end if;
  if v_receipt.credit_status = 'issuing' and v_receipt.credit_claimed_at > now() - interval '5 minutes' then
    raise exception 'זיכוי בהפקה כרגע - נסו שוב בעוד כמה דקות';
  end if;

  update public.receipts
     set credit_status = 'manual', credit_manual_at = now(), credit_error = null, updated_at = now()
   where order_id = p_order_id
  returning * into v_receipt;
  return to_jsonb(v_receipt);
end;
$$;

revoke all on function public.admin_record_credit_failure(text, uuid, text) from public;
revoke all on function public.admin_set_credit_manual(text, uuid, boolean)  from public;
grant execute on function public.set_order_status(text, uuid, text)            to anon, authenticated;
grant execute on function public.admin_record_credit_failure(text, uuid, text) to anon, authenticated;
grant execute on function public.admin_set_credit_manual(text, uuid, boolean)  to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
-- Expect: 0 (no order got a credit due from this migration), false.
select count(*) filter (where credit_status is not null)        as credits_due,
       has_function_privilege('anon', 'public.credit_claim(text, uuid, boolean)', 'execute') as anon_can_claim
from public.receipts;
