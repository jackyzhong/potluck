# How Potluck is built, and why

A short tour for anyone reading the code for the first time. Details are in
[features.md](./features.md), [calculations.md](./calculations.md) and
[db-chart.md](./db-chart.md).

## The shape of it

```mermaid
flowchart LR
  B[Browser<br/>React] -->|page loads, server actions| N[Next.js on Vercel]
  N -->|secret key| P[(Postgres on Supabase)]
  N -->|exchange rates| F[Frankfurter]
  N -->|empty 'changed' message| R[Supabase Realtime]
  R --> B
```

The browser never talks to the database. The server reads a whole group at once
and sends its rows to the page, and the page works out every balance from them.
That is why switching "viewing as" is instant.

## The decisions that matter

### 1. No accounts: the link is the key

People split one dinner or one trip, and sign-up is where they give up. So
whoever has the link can use the group.

- **What it costs:** anyone with the link can edit everything, and a leaked link
  can't be revoked yet ([roadmap](./roadmap.md) §5).
- **What makes it safe enough:** a link is four random words out of 2,048 (about 18
  trillion combinations), and a visitor gets 20 wrong tries, then one every 10 seconds.

### 2. All database access goes through the server

An early version let the browser query Supabase directly under open policies, so
anyone could read or change any group. Now the public roles have no table
access, and each server action checks its input and limits itself to one group.

- **Alternative:** row-level security policies. They work from who is signed in,
  and here nobody is.

### 3. Money is whole numbers

Amounts are stored in cents (or whole yen), never as decimals, because
`0.1 + 0.2` isn't `0.3` in floating point. When CA$10.00 doesn't divide by three,
the leftover cents go to people in a fixed order, so shares always add up to the total.

- **How it's checked:** tests generate hundreds of random groups and confirm that
  balances always sum to zero. The database also refuses an expense whose splits don't add up.

### 4. An exchange rate is fixed when the expense is saved

A ¥5,000 dinner is stored with both its yen total and what it came to in the
group's currency. Balances never look a rate up, so they don't drift overnight.

- **Alternative:** convert at today's rate on every view. Then a settled group
  would come unsettled by itself.
- **Changing the group's currency** updates one row, not the expenses. The group
  keeps one rate per currency it has used and works the rest out when drawn.
  Rewriting every expense was rejected: each change would round again, so going
  to USD and back would not return the original cents.

### 5. Some logic lives in the database

Used where several rows must change together, or be read at the same moment:

| Function | Why it can't be separate queries |
| :--- | :--- |
| `save_expense()` | An expense and its splits must be saved together or not at all. |
| `load_ledgers()` | Separate reads were cut off at 1,000 rows without an error, so large groups showed wrong balances. |
| `take_tokens()` | Two requests arriving together must not spend the same allowance. |

- **What it costs:** SQL functions are harder to test and change than TypeScript,
  so everything else stays in TypeScript.

### 6. Rate limits use a token bucket

Each visitor saves up a burst of 20 writes, refilled one every 5 seconds. A fixed
"one write per 5 seconds" would block normal use, such as adding eight friends in a row.

- **Why the counters are in Postgres:** Vercel runs many copies of the server, so
  counting in memory doesn't work. Redis would, but it is another service to run.
- **If the limiter breaks,** writes are allowed. Being able to use your group matters more.

### 7. Live updates carry no data

After a write, open pages get an empty message, compare a revision number, and
reload if it went up. If two people edit the same expense, the second is told
before replacing the first.

- **Alternative:** stream row changes to the browser. That needs the public table
  access removed in decision 2.
- **What it costs:** one more small request per change.

### 8. Offline shows a saved copy of the rows, not of the page

The browser already works out every balance from a group's rows, so keeping the
rows is enough to show the whole group offline. A service worker of about 150
lines serves one generic page, which reads them.

- **Alternative:** save each group's finished page. Simpler, but live updates
  don't reload the page, so the saved one would fall behind what was on screen.
- **Alternative:** a library such as Serwist. It saves every file of the site by
  default, and here only two pages are needed.
- **What it costs:** a bad service worker could leave people on an old version.
  The network always goes first, and one setting switches it off for everybody.

### 9. New entries go through one route, with an id made on the device

A phone that loses signal can't tell whether its expense arrived, so it has to
send it again, and that must not add a second one. The browser therefore makes the
id, and saving an id the server already has does nothing. Every new expense and
payment goes this way, online or not, so the offline path isn't a rarely used
special case.

- **Alternative:** keep the server actions and add a queue beside them. An action
  belongs to one build of the site, so an entry kept through a new release could
  fail to send. A plain HTTP address stays the same, and the iPhone app can use it.
- **Alternative:** edits and deletes offline too. Those can conflict, and each
  conflict needs a person to choose. Adding can't conflict.
- **What it costs:** an entry can wait on one device without the group knowing,
  so the page says so wherever it appears.

## What it doesn't do yet

- Accounts, so moving to a new phone means finding the link again.
- Editing or deleting without a connection. Adding works.
- Automated tests for the React components, server actions and database functions.
  Those were checked with scripts against a real database.
- The open list is in [KNOWN-ISSUES.md](./KNOWN-ISSUES.md).
