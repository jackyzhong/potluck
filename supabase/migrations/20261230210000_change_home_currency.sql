-- Let a group change its home currency, and change it back.
--
-- No expense or payment is rewritten when that happens. Everything keeps the
-- currency it was recorded in, and the group keeps one rate for each currency it
-- has used, so the app can work out any row in any of them:
--
--   ledgers.first_currency   the home currency the group started with. Null until
--                            the first change, when it is copied from base_currency.
--   ledgers.home_rates       every other home currency the group has had, as units
--                            of it per one unit of first_currency:
--                            {"USD": {"rate": 0.7293, "date": "2026-12-30"}}
--   expenses.base_currency   the home currency base_amount_cents is in, or
--                            amount_cents when there is no conversion. Null means
--                            the group's first one, which is what every row so far
--                            was saved in, so nothing needs filling in.
--
-- Changing is then one update of one row. Changing back shows exactly what was
-- there before, because it was never touched. Payments need no new column: they
-- are always recorded in a home currency.
--
-- The three functions that save an expense take base_currency as an argument with
-- a default, so the release that is live when this is applied keeps working. A
-- changed argument list is a new function, so the old ones are dropped first. Only
-- the base_currency lines in them are new.

alter table public.ledgers
  add column first_currency text,
  add column home_rates jsonb not null default '{}'::jsonb;

alter table public.expenses add column base_currency text;

-- Change the home currency from p_from to p_to. p_rates holds the rates that had
-- to be looked up for it, in the shape of home_rates; the others stay as they are.
-- False when the group is no longer in p_from, because somebody else changed it.
create function public.change_home_currency(p_ledger_id uuid, p_from text, p_to text, p_rates jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ledger public.ledgers%rowtype;
begin
  select * into v_ledger from public.ledgers l where l.id = p_ledger_id for update;
  if v_ledger.id is null then
    raise exception 'ledger not found' using errcode = 'P0002';
  end if;
  if v_ledger.base_currency = p_to then
    return true;
  end if;
  if v_ledger.base_currency <> p_from then
    return false;
  end if;
  v_ledger.first_currency := coalesce(v_ledger.first_currency, v_ledger.base_currency);
  v_ledger.home_rates := v_ledger.home_rates || p_rates;
  -- Without a rate the group's rows couldn't be worked out in it.
  if p_to <> v_ledger.first_currency and not v_ledger.home_rates ? p_to then
    raise exception 'no rate for %', p_to using errcode = '23514';
  end if;

  update public.ledgers
     set base_currency = p_to,
         first_currency = v_ledger.first_currency,
         home_rates = v_ledger.home_rates
   where id = p_ledger_id;
  return true;
end;
$$;

revoke execute on function public.change_home_currency(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.change_home_currency(uuid, text, text, jsonb) to service_role;

drop function public.save_expense_if_unchanged(
  integer, uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
);
drop function public.save_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
);
drop function public.restore_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
);

create function public.save_expense(
  p_ledger_id    uuid,
  p_expense_id   uuid,   -- null to create
  p_payer_id     uuid,
  p_description  text,
  p_amount_cents bigint,
  p_currency     text,
  p_created_at   timestamptz,
  p_splits       jsonb,  -- [{ "user_id": uuid, "amount_cents": int, "weight": number|null }, ...]
  p_split_mode   text default null,
  p_created_by   uuid default null,  -- who is adding it; ignored when editing
  p_base_amount_cents bigint default null,  -- the total in the home currency; null when it needs no conversion
  p_exchange_rate numeric default null,
  p_rate_source  text default null,
  p_rate_date    date default null,
  p_base_currency text default null  -- the home currency p_base_amount_cents is in; null for the group's first
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expense_id uuid;
  v_split_total bigint;
  v_ledger public.ledgers%rowtype;
begin
  if jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'an expense needs at least one split' using errcode = '22023';
  end if;

  select coalesce(sum((s ->> 'amount_cents')::bigint), 0)
    into v_split_total
    from jsonb_array_elements(p_splits) s;
  if v_split_total <> p_amount_cents then
    raise exception 'splits total % but the expense is %', v_split_total, p_amount_cents
      using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.users u where u.id = p_payer_id and u.ledger_id = p_ledger_id
  ) or exists (
    select 1
      from jsonb_array_elements(p_splits) s
     where not exists (
       select 1 from public.users u
        where u.id = (s ->> 'user_id')::uuid and u.ledger_id = p_ledger_id
     )
  ) then
    raise exception 'everyone on an expense must be a member of its ledger' using errcode = '22023';
  end if;

  if p_created_by is not null and not exists (
    select 1 from public.users u where u.id = p_created_by and u.ledger_id = p_ledger_id
  ) then
    raise exception 'the person adding an expense must be a member of its ledger' using errcode = '22023';
  end if;

  select * into v_ledger from public.ledgers l where l.id = p_ledger_id;
  if p_base_currency is not null
     and p_base_currency not in (v_ledger.base_currency, coalesce(v_ledger.first_currency, v_ledger.base_currency))
     and not v_ledger.home_rates ? p_base_currency then
    raise exception '% has never been this group''s currency', p_base_currency using errcode = '23514';
  end if;
  -- An expense already in the currency it is counted in has nothing to convert.
  if p_base_amount_cents is not null
     and p_currency = coalesce(p_base_currency, v_ledger.first_currency, v_ledger.base_currency) then
    raise exception 'an expense in the home currency cannot have an exchange rate' using errcode = '23514';
  end if;

  -- A weight means something only for percent and shares, and those modes
  -- can't be reopened without one.
  if p_split_mode in ('percent', 'shares') then
    if exists (
      select 1 from jsonb_array_elements(p_splits) s
       where jsonb_typeof(s -> 'weight') is distinct from 'number'
    ) then
      raise exception 'every split needs a weight in % mode', p_split_mode using errcode = '22023';
    end if;
  elsif exists (
    select 1 from jsonb_array_elements(p_splits) s
     where jsonb_typeof(s -> 'weight') not in ('null')
  ) then
    raise exception 'weights are only for percent and shares splits' using errcode = '22023';
  end if;

  if p_expense_id is null then
    insert into public.expenses
      (ledger_id, payer_id, description, amount_cents, original_currency, created_at,
       split_mode, created_by, base_amount_cents, exchange_rate, rate_source, rate_date,
       base_currency)
    values
      (p_ledger_id, p_payer_id, p_description, p_amount_cents, p_currency, p_created_at,
       p_split_mode, p_created_by, p_base_amount_cents, p_exchange_rate, p_rate_source, p_rate_date,
       p_base_currency)
    returning id into v_expense_id;
  else
    -- created_by is left alone: "added by" names whoever first added it, not
    -- whoever last edited it.
    update public.expenses
       set payer_id = p_payer_id,
           description = p_description,
           amount_cents = p_amount_cents,
           original_currency = p_currency,
           created_at = p_created_at,
           split_mode = p_split_mode,
           base_amount_cents = p_base_amount_cents,
           exchange_rate = p_exchange_rate,
           rate_source = p_rate_source,
           rate_date = p_rate_date,
           base_currency = p_base_currency
     where id = p_expense_id
       and ledger_id = p_ledger_id
    returning id into v_expense_id;

    if v_expense_id is null then
      raise exception 'expense not found in this ledger' using errcode = 'P0002';
    end if;

    delete from public.splits where expense_id = v_expense_id;
  end if;

  insert into public.splits (expense_id, user_id, amount_cents, weight)
  select v_expense_id, (s ->> 'user_id')::uuid, (s ->> 'amount_cents')::bigint, (s ->> 'weight')::numeric
    from jsonb_array_elements(p_splits) s;

  return v_expense_id;
end;
$$;

revoke execute on function public.save_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date, text
) from public, anon, authenticated;
grant execute on function public.save_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date, text
) to service_role;

create function public.restore_expense(
  p_ledger_id    uuid,
  p_expense_id   uuid,
  p_payer_id     uuid,
  p_description  text,
  p_amount_cents bigint,
  p_currency     text,
  p_created_at   timestamptz,
  p_splits       jsonb,
  p_split_mode   text default null,
  p_created_by   uuid default null,
  p_base_amount_cents bigint default null,  -- the total in the home currency; null when it needs no conversion
  p_exchange_rate numeric default null,
  p_rate_source  text default null,
  p_rate_date    date default null,
  p_base_currency text default null  -- the home currency p_base_amount_cents is in; null for the group's first
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_split_total bigint;
  v_ledger public.ledgers%rowtype;
begin
  if p_expense_id is null then
    raise exception 'expense id is required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.ledgers l where l.id = p_ledger_id) then
    raise exception 'ledger not found' using errcode = 'P0002';
  end if;

  if jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'an expense needs at least one split' using errcode = '22023';
  end if;

  select coalesce(sum((s ->> 'amount_cents')::bigint), 0)
    into v_split_total
    from jsonb_array_elements(p_splits) s;
  if v_split_total <> p_amount_cents then
    raise exception 'splits total % but the expense is %', v_split_total, p_amount_cents
      using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.users u where u.id = p_payer_id and u.ledger_id = p_ledger_id
  ) or exists (
    select 1
      from jsonb_array_elements(p_splits) s
     where not exists (
       select 1 from public.users u
        where u.id = (s ->> 'user_id')::uuid and u.ledger_id = p_ledger_id
     )
  ) then
    raise exception 'everyone on an expense must be a member of its ledger' using errcode = '22023';
  end if;

  if p_created_by is not null and not exists (
    select 1 from public.users u where u.id = p_created_by and u.ledger_id = p_ledger_id
  ) then
    raise exception 'the person adding an expense must be a member of its ledger' using errcode = '22023';
  end if;

  select * into v_ledger from public.ledgers l where l.id = p_ledger_id;
  if p_base_currency is not null
     and p_base_currency not in (v_ledger.base_currency, coalesce(v_ledger.first_currency, v_ledger.base_currency))
     and not v_ledger.home_rates ? p_base_currency then
    raise exception '% has never been this group''s currency', p_base_currency using errcode = '23514';
  end if;
  -- An expense already in the currency it is counted in has nothing to convert.
  if p_base_amount_cents is not null
     and p_currency = coalesce(p_base_currency, v_ledger.first_currency, v_ledger.base_currency) then
    raise exception 'an expense in the home currency cannot have an exchange rate' using errcode = '23514';
  end if;

  if p_split_mode in ('percent', 'shares') then
    if exists (
      select 1 from jsonb_array_elements(p_splits) s
       where jsonb_typeof(s -> 'weight') is distinct from 'number'
    ) then
      raise exception 'every split needs a weight in % mode', p_split_mode using errcode = '22023';
    end if;
  elsif exists (
    select 1 from jsonb_array_elements(p_splits) s
     where jsonb_typeof(s -> 'weight') not in ('null')
  ) then
    raise exception 'weights are only for percent and shares splits' using errcode = '22023';
  end if;

  -- Idempotent guard for repeated Undo clicks within the same ledger.
  if exists (
    select 1 from public.expenses e
     where e.id = p_expense_id and e.ledger_id = p_ledger_id
  ) then
    return p_expense_id;
  end if;

  insert into public.expenses
    (id, ledger_id, payer_id, description, amount_cents, original_currency, created_at,
     split_mode, created_by, base_amount_cents, exchange_rate, rate_source, rate_date,
     base_currency)
  values
    (p_expense_id, p_ledger_id, p_payer_id, p_description, p_amount_cents, p_currency, p_created_at,
     p_split_mode, p_created_by, p_base_amount_cents, p_exchange_rate, p_rate_source, p_rate_date,
     p_base_currency);

  insert into public.splits (expense_id, user_id, amount_cents, weight)
  select p_expense_id, (s ->> 'user_id')::uuid, (s ->> 'amount_cents')::bigint, (s ->> 'weight')::numeric
    from jsonb_array_elements(p_splits) s;

  return p_expense_id;
end;
$$;

revoke execute on function public.restore_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date, text
) from public, anon, authenticated;
grant execute on function public.restore_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date, text
) to service_role;

create function public.save_expense_if_unchanged(
  p_expected_version integer,
  p_ledger_id    uuid,
  p_expense_id   uuid,
  p_payer_id     uuid,
  p_description  text,
  p_amount_cents bigint,
  p_currency     text,
  p_created_at   timestamptz,
  p_splits       jsonb,
  p_split_mode   text default null,
  p_created_by   uuid default null,
  p_base_amount_cents bigint default null,
  p_exchange_rate numeric default null,
  p_rate_source  text default null,
  p_rate_date    date default null,
  p_base_currency text default null  -- the home currency p_base_amount_cents is in; null for the group's first
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_version integer;
begin
  select e.version into v_version
    from public.expenses e
   where e.id = p_expense_id and e.ledger_id = p_ledger_id
     for update;
  if v_version is null then
    raise exception 'expense not found in this ledger' using errcode = 'P0002';
  end if;
  if v_version <> p_expected_version then
    raise exception 'the expense has changed since it was opened'
      using errcode = 'CN001', detail = v_version::text;
  end if;

  return public.save_expense(
    p_ledger_id => p_ledger_id, p_expense_id => p_expense_id, p_payer_id => p_payer_id,
    p_description => p_description, p_amount_cents => p_amount_cents, p_currency => p_currency,
    p_created_at => p_created_at, p_splits => p_splits, p_split_mode => p_split_mode,
    p_created_by => p_created_by, p_base_amount_cents => p_base_amount_cents,
    p_exchange_rate => p_exchange_rate, p_rate_source => p_rate_source, p_rate_date => p_rate_date,
    p_base_currency => p_base_currency
  );
end;
$$;

revoke execute on function public.save_expense_if_unchanged(
  integer, uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date, text
) from public, anon, authenticated;
grant execute on function public.save_expense_if_unchanged(
  integer, uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date, text
) to service_role;
