-- Exchange rates for expenses in another currency (KNOWN-ISSUES 1.4, 1.5).
--
-- A group settles in its home currency (`ledgers.base_currency`). An expense
-- keeps what was really paid in amount_cents and original_currency, and these
-- four columns say what it counts as:
--
--   base_amount_cents  the total in the home currency, worked out once when the
--                      expense is saved. Balances use this and never look a
--                      rate up, so they can't drift as rates move.
--   exchange_rate      home-currency units per one unit of original_currency.
--   rate_source        'published' (looked up) or 'manual' (someone typed what
--                      it came to, for example from a card statement).
--   rate_date          the day a published rate is from.
--
-- All four are set together or not at all. All null means the expense counts as
-- entered. That is right for home-currency expenses, and it leaves every
-- existing foreign expense counting one for one, exactly as it does today, so
-- applying this changes nobody's balance. The app labels those, and editing one
-- can give it a real rate.
--
-- splits need no new column: a person's converted share is derived from
-- base_amount_cents, so the shares always add up to it.
--
-- save_expense() and restore_expense() take the new values as arguments with
-- defaults, so the release that is live when this is applied keeps working. A
-- changed argument list is a new function, so the old ones are dropped first;
-- PostgREST can't choose between two overloads.

alter table public.expenses
  add column base_amount_cents bigint,
  add column exchange_rate numeric,
  add column rate_source text,
  add column rate_date date;

-- Spelled out with IS NOT NULL because a check that evaluates to null passes.
alter table public.expenses
  add constraint expenses_conversion_check check (
    (
      base_amount_cents is null and exchange_rate is null
      and rate_source is null and rate_date is null
    ) or (
      base_amount_cents is not null and base_amount_cents > 0
      and exchange_rate is not null and exchange_rate > 0
      and rate_source is not null and rate_source in ('published', 'manual')
      and (rate_source = 'published') = (rate_date is not null)
    )
  );

drop function public.save_expense(uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid);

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
  p_rate_date    date default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expense_id uuid;
  v_split_total bigint;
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

  -- An expense already in the home currency has nothing to convert.
  if p_base_amount_cents is not null and exists (
    select 1 from public.ledgers l where l.id = p_ledger_id and l.base_currency = p_currency
  ) then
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
       split_mode, created_by, base_amount_cents, exchange_rate, rate_source, rate_date)
    values
      (p_ledger_id, p_payer_id, p_description, p_amount_cents, p_currency, p_created_at,
       p_split_mode, p_created_by, p_base_amount_cents, p_exchange_rate, p_rate_source, p_rate_date)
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
           rate_date = p_rate_date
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
  bigint, numeric, text, date
)
  from public, anon, authenticated;
grant execute on function public.save_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
)
  to service_role;

drop function public.restore_expense(uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid);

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
  p_rate_date    date default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_split_total bigint;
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

  -- An expense already in the home currency has nothing to convert.
  if p_base_amount_cents is not null and exists (
    select 1 from public.ledgers l where l.id = p_ledger_id and l.base_currency = p_currency
  ) then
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
     split_mode, created_by, base_amount_cents, exchange_rate, rate_source, rate_date)
  values
    (p_expense_id, p_ledger_id, p_payer_id, p_description, p_amount_cents, p_currency, p_created_at,
     p_split_mode, p_created_by, p_base_amount_cents, p_exchange_rate, p_rate_source, p_rate_date);

  insert into public.splits (expense_id, user_id, amount_cents, weight)
  select p_expense_id, (s ->> 'user_id')::uuid, (s ->> 'amount_cents')::bigint, (s ->> 'weight')::numeric
    from jsonb_array_elements(p_splits) s;

  return p_expense_id;
end;
$$;

revoke execute on function public.restore_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
) from public, anon, authenticated;
grant execute on function public.restore_expense(
  uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
) to service_role;
