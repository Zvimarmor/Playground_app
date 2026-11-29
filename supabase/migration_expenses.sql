-- =========================================================
--  Migration: event expenses and their receipts (/admin/expenses)
--  Run once in the Supabase SQL editor on the LIVE database.
--  Idempotent and in one transaction. Touches nothing that exists today.
--
--  * public.expenses - one row per expense. Not readable or writable with the
--    anon key at all; every read and write goes through the admin_* functions
--    below, which check the admin PIN (the same model as orders).
--  * Storage bucket 'expense-receipts' - PRIVATE: no public URLs. Every
--    upload, view, download and delete needs the admin PIN, which the page
--    sends in an x-admin-pin header (as the photo indexer does). Files are
--    viewed through short-lived signed URLs, which need the PIN to create.
-- =========================================================

begin;

-- ---------- table ----------------------------------------------------------

create table if not exists public.expenses (
  id                uuid primary key default gen_random_uuid(),
  purchased_on      date          not null,
  vendor            text          not null check (char_length(vendor) between 1 and 120),
  amount            numeric(10,2) not null check (amount > 0 and amount < 1000000),
  description       text          check (char_length(description) <= 1000),
  paid_by           text          check (char_length(paid_by) <= 80),
  -- The uploader confirmed the receipt is made out to Amir Cohen-Elisaf.
  billed_to_amir    boolean       not null check (billed_to_amir),
  -- The receipt file in 'expense-receipts'; null = "חסר קובץ קבלה".
  file_path         text,
  file_name         text,
  file_type         text,
  file_size         int,
  created_at        timestamptz   not null default now(),
  updated_at        timestamptz   not null default now()
);
create index if not exists expenses_purchased_on_idx on public.expenses (purchased_on desc, created_at desc);

alter table public.expenses enable row level security;
revoke all on public.expenses from anon, authenticated;

-- ---------- functions (admin PIN) -----------------------------------------

-- Every expense, newest purchase first.
create or replace function public.admin_expenses(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return coalesce((
    select jsonb_agg(to_jsonb(e) order by e.purchased_on desc, e.created_at desc)
    from public.expenses e
  ), '[]'::jsonb);
end;
$$;

-- Creates (p_id null) or updates an expense's details. The file is set
-- separately, after the upload, by admin_set_expense_file().
create or replace function public.admin_save_expense(
  p_pin          text,
  p_id           uuid,
  p_purchased_on date,
  p_vendor       text,
  p_amount       numeric,
  p_description  text,
  p_paid_by      text,
  p_confirmed    boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor  text := btrim(coalesce(p_vendor, ''));
  v_desc    text := nullif(btrim(coalesce(p_description, '')), '');
  v_paid_by text := nullif(btrim(coalesce(p_paid_by, '')), '');
  v_row     public.expenses;
begin
  perform public._require_pin(p_pin, 'admin');
  if p_confirmed is not true then
    raise exception 'יש לאשר שהקבלה רשומה על שם אמיר כהן-אליסף';
  end if;
  if char_length(v_vendor) not between 1 and 120 then
    raise exception 'נא למלא מאיפה נקנה / שם הספק';
  end if;
  if p_purchased_on is null or p_purchased_on > current_date + 1 or p_purchased_on < date '2020-01-01' then
    raise exception 'נא למלא תאריך רכישה תקין';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000 then
    raise exception 'נא למלא מחיר תקין בש״ח';
  end if;
  if char_length(v_desc) > 1000 then
    raise exception 'הפירוט ארוך מדי';
  end if;
  if char_length(v_paid_by) > 80 then
    raise exception 'השם בשדה "מי שילם" ארוך מדי';
  end if;

  if p_id is null then
    insert into public.expenses (purchased_on, vendor, amount, description, paid_by, billed_to_amir)
    values (p_purchased_on, v_vendor, round(p_amount, 2), v_desc, v_paid_by, true)
    returning * into v_row;
  else
    update public.expenses set
      purchased_on   = p_purchased_on,
      vendor         = v_vendor,
      amount         = round(p_amount, 2),
      description    = v_desc,
      paid_by        = v_paid_by,
      billed_to_amir = true,
      updated_at     = now()
    where id = p_id
    returning * into v_row;
    if not found then
      raise exception 'ההוצאה לא נמצאה';
    end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

-- Points an expense at its uploaded file (or at none, with p_path null).
-- The file must sit in the expense's own folder, "<expense id>/...".
-- Returns the expense and the path it replaced, which the page then deletes.
create or replace function public.admin_set_expense_file(
  p_pin  text,
  p_id   uuid,
  p_path text,
  p_name text,
  p_type text,
  p_size int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text;
  v_row public.expenses;
begin
  perform public._require_pin(p_pin, 'admin');
  if p_path is not null and p_path not like p_id::text || '/%' then
    raise exception 'נתיב קובץ לא תקין';
  end if;

  select file_path into v_old from public.expenses where id = p_id for update;
  if not found then
    raise exception 'ההוצאה לא נמצאה';
  end if;

  update public.expenses set
    file_path  = p_path,
    file_name  = case when p_path is null then null else left(p_name, 200) end,
    file_type  = case when p_path is null then null else left(p_type, 100) end,
    file_size  = case when p_path is null then null else p_size end,
    updated_at = now()
  where id = p_id
  returning * into v_row;

  return jsonb_build_object('expense', to_jsonb(v_row),
                            'previous_path', case when v_old is distinct from p_path then v_old end);
end;
$$;

-- Deletes an expense. Returns its file path so the page can delete the file.
create or replace function public.admin_delete_expense(p_pin text, p_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_path text;
begin
  perform public._require_pin(p_pin, 'admin');
  delete from public.expenses where id = p_id returning file_path into v_path;
  if not found then
    raise exception 'ההוצאה לא נמצאה';
  end if;
  return v_path;
end;
$$;

grant execute on function public.admin_expenses(text)                                                    to anon, authenticated;
grant execute on function public.admin_save_expense(text, uuid, date, text, numeric, text, text, boolean) to anon, authenticated;
grant execute on function public.admin_set_expense_file(text, uuid, text, text, text, int)               to anon, authenticated;
grant execute on function public.admin_delete_expense(text, uuid)                                         to anon, authenticated;

-- ---------- storage: private bucket ---------------------------------------

-- 20 MB per file: phone photos and scanned PDFs. HEIC is what iPhones save.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expense-receipts', 'expense-receipts', false, 20971520,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do update set
  public             = false,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- True when the current Storage request carries the admin PIN in x-admin-pin.
create or replace function public.request_has_admin_pin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    public.verify_pin(nullif(current_setting('request.headers', true), '')::json ->> 'x-admin-pin') = 'admin',
    false
  );
$$;
grant execute on function public.request_has_admin_pin() to anon, authenticated;

drop policy if exists "expense-receipts admin read"   on storage.objects;
drop policy if exists "expense-receipts admin insert" on storage.objects;
drop policy if exists "expense-receipts admin update" on storage.objects;
drop policy if exists "expense-receipts admin delete" on storage.objects;

create policy "expense-receipts admin read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'expense-receipts' and public.request_has_admin_pin());

create policy "expense-receipts admin insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'expense-receipts' and public.request_has_admin_pin());

create policy "expense-receipts admin update" on storage.objects
  for update to anon, authenticated
  using (bucket_id = 'expense-receipts' and public.request_has_admin_pin())
  with check (bucket_id = 'expense-receipts' and public.request_has_admin_pin());

create policy "expense-receipts admin delete" on storage.objects
  for delete to anon, authenticated
  using (bucket_id = 'expense-receipts' and public.request_has_admin_pin());

commit;

-- ---------- check -----------------------------------------------------------
-- Expect: bucket_is_public false, 4 policies, anon_can_read_expenses false.
select
  (select public from storage.buckets where id = 'expense-receipts')               as bucket_is_public,
  (select count(*) from pg_policies
    where schemaname = 'storage' and policyname like 'expense-receipts admin %')   as policies,
  has_table_privilege('anon', 'public.expenses', 'select')                         as anon_can_read_expenses;
