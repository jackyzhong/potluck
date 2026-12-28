-- Rate limiting for writes (KNOWN-ISSUES 2.5).
--
-- Token buckets: each key holds up to `burst` tokens and gains one every
-- `refill_seconds`. A write takes one token from every bucket it counts
-- against, or from none of them when any is empty. The limits themselves live
-- in src/lib/rateLimit.ts; this only does the counting, here because Vercel
-- runs many copies of the server and they need to share one count.
--
-- A key with no row is a full bucket, so rows can be deleted once they have
-- had time to refill. Unlogged because losing the counts in a crash is fine.
--
-- The app allows writes when this function is missing or fails, so it can be
-- applied before or after the code that calls it.

create unlogged table public.rate_limits (
  key        text primary key,
  tokens     double precision not null,
  updated_at timestamptz not null
);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;
grant select, insert, update, delete on public.rate_limits to service_role;

-- p_buckets: [{ "key": text, "burst": number, "refill_seconds": number }, ...]
-- Returns 0 when the write may go ahead, else the seconds until it could.
create function public.take_tokens(p_buckets jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now  timestamptz;
  v_wait double precision;
begin
  -- Always in key order, so two requests can't each hold what the other needs.
  insert into public.rate_limits (key, tokens, updated_at)
  select b.key, b.burst, clock_timestamp()
    from jsonb_to_recordset(p_buckets) as b(key text, burst double precision)
   order by b.key
  on conflict (key) do nothing;

  perform 1
     from public.rate_limits r
    where r.key in (select b.key from jsonb_to_recordset(p_buckets) as b(key text))
    order by r.key
      for update;

  -- Read after the locks: now() is when the transaction began, which can be
  -- before another request's write.
  v_now := clock_timestamp();

  select max((1 - least(b.burst, r.tokens + greatest(0, extract(epoch from v_now - r.updated_at)) / b.refill_seconds))
             * b.refill_seconds)
    into v_wait
    from public.rate_limits r
    join jsonb_to_recordset(p_buckets) as b(key text, burst double precision, refill_seconds double precision)
      on b.key = r.key;

  if v_wait > 0 then
    -- Drop the full buckets just created, so that a flood of refused requests
    -- with made-up group ids can't fill the table.
    delete from public.rate_limits r
     using jsonb_to_recordset(p_buckets) as b(key text, burst double precision)
     where r.key = b.key and r.tokens >= b.burst;
    return ceil(v_wait);
  end if;

  update public.rate_limits r
     set tokens = least(b.burst, r.tokens + greatest(0, extract(epoch from v_now - r.updated_at)) / b.refill_seconds) - 1,
         updated_at = v_now
    from jsonb_to_recordset(p_buckets) as b(key text, burst double precision, refill_seconds double precision)
   where b.key = r.key;

  -- Now and then, clear out what has long since refilled. Every bucket is full
  -- again within a day.
  if random() < 0.01 then
    delete from public.rate_limits
     where key in (
       select r.key from public.rate_limits r
        where r.updated_at < v_now - interval '1 day'
        limit 1000
          for update skip locked
     );
  end if;

  return 0;
end;
$$;

revoke execute on function public.take_tokens(jsonb) from public, anon, authenticated;
grant execute on function public.take_tokens(jsonb) to service_role;
