-- Live updates, and noticing when two people edit the same thing.
--
-- ledgers.revision goes up on every change to a group: its settings, members,
-- expenses and payments. An open page compares it with the one it was loaded
-- with, so it reloads only when something really changed. splits need no
-- trigger, because every write to them also writes their expense.
--
-- expenses.version and payments.version go up each time that row is edited. A
-- save says which version it started from, and is refused when someone else has
-- changed the row since.
--
-- Everything is added with defaults and no existing function changes, so the
-- release that is live when this is applied keeps working. Apply it before
-- deploying the code that reads these columns.

alter table public.ledgers add column revision bigint not null default 1;
alter table public.expenses add column version integer not null default 1;
alter table public.payments add column version integer not null default 1;

create function public.bump_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger expenses_version before update on public.expenses
  for each row execute function public.bump_version();
create trigger payments_version before update on public.payments
  for each row execute function public.bump_version();

create function public.bump_own_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;

create trigger ledgers_revision before update on public.ledgers
  for each row execute function public.bump_own_revision();

-- The assignment below only has to touch the row; bump_own_revision() counts it.
-- When a whole group is being deleted its row is already gone and this matches
-- nothing.
create function public.bump_ledger_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.ledgers set revision = revision where id = old.ledger_id;
  else
    update public.ledgers set revision = revision where id = new.ledger_id;
  end if;
  return null;
end;
$$;

create trigger users_ledger_revision after insert or update or delete on public.users
  for each row execute function public.bump_ledger_revision();
create trigger expenses_ledger_revision after insert or update or delete on public.expenses
  for each row execute function public.bump_ledger_revision();
create trigger payments_ledger_revision after insert or update or delete on public.payments
  for each row execute function public.bump_ledger_revision();

-- save_expense() for an edit that started from a known version. Raises CN001,
-- with the current version as its detail, when the expense has changed since.
-- The row stays locked until the save commits, so two edits can't both pass.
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
  p_rate_date    date default null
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
    p_exchange_rate => p_exchange_rate, p_rate_source => p_rate_source, p_rate_date => p_rate_date
  );
end;
$$;

revoke execute on function public.bump_version() from public, anon, authenticated;
revoke execute on function public.bump_own_revision() from public, anon, authenticated;
revoke execute on function public.bump_ledger_revision() from public, anon, authenticated;
revoke execute on function public.save_expense_if_unchanged(
  integer, uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
) from public, anon, authenticated;
grant execute on function public.save_expense_if_unchanged(
  integer, uuid, uuid, uuid, text, bigint, text, timestamptz, jsonb, text, uuid,
  bigint, numeric, text, date
) to service_role;
