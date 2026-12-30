# Known Issues & Improvement Log

A running list of things that are wrong, fragile, or worth improving — kept
separate from [HANDOFF.md](./HANDOFF.md), which is a point-in-time snapshot of
one work session. Add to this file whenever something is noticed but not fixed;
delete an entry when it is genuinely resolved. Entry numbers are stable IDs
that other docs cite, so gaps are expected — do not renumber.

Each entry says how it was established. **Confirmed** means it was reproduced or
queried directly against the live database; **observed** means it was read out
of the code and looks wrong but has not been exercised.

---

## 1. Correctness — affects users today

### 1.6 Payments are home-currency only · Known, by design for now

Expenses can be in any currency, but a payment is always recorded in the
group's home currency, and the server refuses anything else (a payment already
stored in another currency can still be corrected in it). Someone who hands
over ¥5,000 has to type what that was worth.

**Next step:** let people pay each other back in another currency, and offer
separate balances per currency. A payment needs the same four conversion
columns `expenses` has, and `homeGroupData()` in `src/lib/glow/conversion.ts`
is the one place that would have to apply them.

### 1.7 Foreign expenses from before exchange rates still count 1:1 · Confirmed

Until rates were added, a foreign expense counted one for one (US$200 as
CA$200). Those rows were left alone, because converting them would move
balances people may already have settled. They have no `base_amount_cents`, are
marked "at 1:1" in the ledger, and explain themselves in the details panel.

**To correct one:** open it, Edit, "Use the Aug 1 rate", Save. There is no bulk
tool.

---

## 2. Data integrity & access control

### 2.5 Nothing stops a flood before it reaches the app · Known

Writes, new groups and `GET /api/rate` are rate limited (features.md §6). Page
loads and `GET /api/revision` are not, and a refused write still costs one
database call.

**Next step:** a rate-limit rule in Vercel's firewall, which turns traffic away
before our code runs. The Hobby plan includes one. Suggested: 300 requests a
minute per IP address, logging only for a few days before it blocks.

## 4. Product & UX

### 4.3 A group's home currency can't be changed · Known

It is chosen when the group is created. Don't change `ledgers.base_currency` by
hand either: every converted expense stores its total in the home currency it
was saved under, so those totals would silently be read as the new one. A real
"change currency" feature has to convert every expense and payment again.

### 4.4 iPhone users can lose their list of groups · Observed

The `/groups` list and each "which one are you" choice live only in
`localStorage`. Safari deletes script-written storage after 7 days of browser use
without a visit to the site ([WebKit](https://webkit.org/tracking-prevention/)).
Not reproduced on a device.

An installed copy (features.md §10) appears to be treated separately, and keeps
its own list. Also not reproduced on a device.

**Next step:** keep the same list in a cookie set by the server, which that rule
does not cover. Accounts ([roadmap.md](./roadmap.md) §4) are the full fix.

### 4.5 A "Copy for AI" link loses its details if the words are retyped · Confirmed

The link works exactly as the prompt gives it. If the group's words are changed
to capitals, or the hyphens are dropped, the page still opens, but the redirect
to the usual address drops the part after `#`, so the form isn't filled in.

## 5. Engineering & tooling

### 5.1 Test coverage stops at the balance math · Partly resolved

`npm test` now runs `src/lib/balances.test.ts` on Node's built-in runner with
type stripping — no test dependencies. It covers the balance and payment
arithmetic as randomized property tests over 300 generated ledgers, all with
mixed currencies.

`src/lib/validation.test.ts` covers the parsing every server action does on
its input. The Glow redesign added tests for every pure piece of the UI
logic under `src/lib/glow/`: the viewer calculations (checked against
`src/lib/glow/fixtures/expected.json`), the four split modes and
their validation, panel state, search and filters, keyboard shortcuts, and
the hero and details wording. `npm run lint` is clean. The `save_expense()` database function was exercised against a
local Postgres when written, and again on the dev project when exchange rates
were added, but has no automated test.

What is still uncovered: every React component and the server actions' calls
to Supabase. Those need a browser or a live database, so they remain manual. Adding a component test setup is the next step if this
starts to bite.

### 5.4 The remote sandbox cannot reach Supabase · Environment note

The agent sandbox's network policy blocks `supabase.co`, so the app cannot be
exercised end-to-end against the real project from there — the ledger page
404s because its server-side fetch fails. Work in that environment has been
verified against a local PostgREST-compatible mock instead, which is fine for
UI behaviour but cannot cover anything RLS- or Realtime-dependent.

**Implication:** database-level behaviour has to be verified by querying the
project directly (via SQL) or on the Vercel deploy. Do not read a passing local
run as proof that a policy or subscription works.

---

## 6. Reserved / intentionally unused

Not problems — recorded so they are not mistaken for dead code:
`users.is_placeholder`, `users.device_token`, `users.phone_number` and
`users.auth_user_id` all exist in the schema ahead of the app. They were
scaffolded for a join/claim flow that is explicitly deprioritized; see
[features.md](./features.md) and [db-chart.md](./db-chart.md).
