-- Load whole groups in one call (KNOWN-ISSUES 1.8).
--
-- The app used to fetch splits with `expense_id in (...every expense id...)`.
-- The ids travel in the URL, so from 399 expenses the request failed, and the
-- API returns at most 1,000 rows per query without saying it left any out.
-- Either way the balances came out wrong.
--
-- A function result is one value, so neither limit applies to it. It is also a
-- single statement, so an expense and its splits always come from the same
-- moment, even while someone is saving.
--
-- Returns [{ "ledger", "users", "expenses", "splits", "payments" }, ...], and
-- leaves out ids that don't exist. Members are listed column by column because
-- these rows reach the browser and the table has private columns.
--
-- Nothing existing changes, so the release that is live when this is applied
-- keeps working. Apply it before deploying the code that calls it.

create index expenses_ledger_id_idx on public.expenses (ledger_id);
create index users_ledger_id_idx on public.users (ledger_id);

create function public.load_ledgers(p_ledger_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'ledger', to_jsonb(l),
    'users', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', u.id,
               'ledger_id', u.ledger_id,
               'name', u.name,
               'is_placeholder', u.is_placeholder,
               'archived_at', u.archived_at,
               'created_at', u.created_at
             ) order by u.created_at, u.id), '[]'::jsonb)
        from public.users u
       where u.ledger_id = l.id
    ),
    'expenses', (
      select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at desc, e.id), '[]'::jsonb)
        from public.expenses e
       where e.ledger_id = l.id
    ),
    'splits', (
      select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
        from public.splits s
        join public.expenses e on e.id = s.expense_id
       where e.ledger_id = l.id
    ),
    'payments', (
      select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id), '[]'::jsonb)
        from public.payments p
       where p.ledger_id = l.id
    )
  )), '[]'::jsonb)
    from public.ledgers l
   where l.id = any(p_ledger_ids);
$$;

revoke execute on function public.load_ledgers(uuid[]) from public, anon, authenticated;
grant execute on function public.load_ledgers(uuid[]) to service_role;
