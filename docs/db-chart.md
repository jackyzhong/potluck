
The schema's source of truth is [`supabase/migrations/`](../supabase/migrations/). Change the database by adding a migration there, and update this page in the same change.

ERD:
```mermaid
erDiagram
    LEDGERS ||--o{ USERS : "contains"
    LEDGERS ||--o{ EXPENSES : "tracks"
    USERS ||--o{ EXPENSES : "pays for"
    EXPENSES ||--|{ SPLITS : "is divided into"
    USERS ||--o{ SPLITS : "owes money via"
    LEDGERS ||--o{ PAYMENTS : "records"
    USERS ||--o{ PAYMENTS : "settles up via"
```



## Table Field Specifications

### Table: `ledgers`

The "Global Registry" for all Potluck groups. Every row represents a unique event or trip.

- **Purpose:** Acts as a secure, isolated container.
- **Key Logic:** The `slug` (four random words) is the secret key in the URL. If a user has the link, they have access to this specific ledger's data. The `id` is never shown but opens the group too, through links from before words and in server actions, so treat both as secret.

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK, Default: gen_random_uuid() | Unique identifier for the group. |
| `slug` | TEXT | NOT NULL, unique by its letters, Default: new_ledger_slug() | The words in the group's link, e.g. `otter-lantern-maple-brave`. |
| `title` | TEXT | NOT NULL | Display name (e.g., "Japan 2026"). |
| `base_currency` | TEXT | NOT NULL, Default: 'CAD' | The group's home currency: every balance and payment is in it. Changed only by `change_home_currency()`, which also keeps the two columns below right. |
| `first_currency` | TEXT | Optional | The home currency the group started with, which `home_rates` are measured from. Null until the home currency is first changed. |
| `home_rates` | JSONB | NOT NULL, Default: '{}' | The group's rate for every other home currency it has had: units of it per one of `first_currency`, and the day it is from. E.g. `{"USD": {"rate": 0.6944, "date": "2026-12-30"}}`. |
| `emoji` | TEXT | Optional | Emoji chosen by the organizer to represent the group. |
| `simplify_debts` | BOOLEAN | NOT NULL, Default: true | Whether the Balances tab collapses debts into the fewest possible transfers. It belongs to the ledger rather than to a viewer, so toggling it changes the view for everyone in the group; other viewers see the change live. |
| `revision` | BIGINT | NOT NULL, Default: 1 | Goes up on every change to the group, its members, expenses or payments (triggers). Open pages compare it to know when to reload. |
| `created_at` | TIMESTAMPTZ | Default: NOW() | Timestamp for audit/sorting. |

### Table: `users`

Stores every person associated with a specific ledger.

- **Purpose:** Tracks who is involved in a ledger.
- **Key Logic:** Every user row is created as a "Placeholder" today — an organizer (or any participant) adds a name via the "Manage Users" flow. There is currently no join/claim flow; the fields below that were scaffolded for that are unused by the app for now.

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK, Default: gen_random_uuid() | Unique identifier for the participant. |
| `ledger_id` | UUID | FK -> ledgers.id, NOT NULL, ON DELETE CASCADE | Links the user to a specific group. |
| `name` | TEXT | NOT NULL | Display name for the user. |
| `is_placeholder`| BOOLEAN | Default: true | **Reserved for a future feature.** Every row is currently created with this set to `true`; no code path ever flips it, since claiming isn't implemented yet. |
| `device_token` | TEXT | Optional | **Reserved for a future feature.** Intended to store a local browser ID for account-less entry; not currently read or written anywhere in the app. |
| `phone_number` | TEXT | Optional | **Reserved for a future feature.** Present in the live schema, ahead of any app code that uses it — likely prep for phone-based claiming/2FA (see PRD 5.1). |
| `auth_user_id` | UUID | Optional | **Reserved for a future feature.** Present in the live schema, ahead of any app code that uses it. |
| `created_at` | TIMESTAMPTZ | Default: NOW() | Timestamp for audit trail. |
| `archived_at` | TIMESTAMPTZ | Optional | Set when a member with activity is removed. Archived members are hidden from pickers for new expenses and payments but stay on existing records and in balances. See `remove_member()` below and [features.md](./features.md) §1. |

### Table: `expenses`

Records the act of spending money.

- **Purpose:** Documents the "Disbursement"—who fronted the cash for the group.
- **Key Logic:** Stores the `amount_cents` as an **Integer** to prevent rounding errors.

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK, Default: gen_random_uuid() | Unique identifier for the expense. |
| `ledger_id` | UUID | FK -> ledgers.id, NOT NULL, ON DELETE CASCADE | Group this expense belongs to. |
| `payer_id` | UUID | FK -> users.id, NOT NULL | The user who fronted the cash. |
| `description` | TEXT | Optional | Note (e.g., "Dinner at 7-Eleven"). The app shows "Untitled Expense" when it is missing. |
| `amount_cents` | BIGINT | NOT NULL | Total cost as entered, in the smallest unit of `original_currency` (cents, or whole yen). |
| `original_currency`| TEXT | NOT NULL, Default: 'CAD' | Currency used at point of sale. |
| `base_amount_cents` | BIGINT | Optional, > 0 | What the expense counts as, in the smallest unit of `base_currency`. Fixed when the expense is saved. |
| `base_currency` | TEXT | Optional | The home currency when the expense was saved, which `base_amount_cents` is in. Null means the group's first one. |
| `exchange_rate` | NUMERIC | Optional, > 0 | `base_currency` per one unit of `original_currency`. |
| `rate_source` | TEXT | Optional, 'published' or 'manual' | Whether the rate was looked up, or worked out from a total somebody typed. |
| `rate_date` | DATE | Optional | The day a published rate is from. Null for a manual one. |
| `version` | INTEGER | NOT NULL, Default: 1 | Goes up on every edit (trigger). `save_expense_if_unchanged()` refuses an edit that started from an older one. `payments` has the same column. |
| `created_at` | TIMESTAMPTZ | NOT NULL, Default: NOW() | Doubles as the expense's transaction date/time. It is user-editable at entry (defaults to "now," but can be backdated) and drives the chronological ordering of the expense list — whatever date/time the user picks is where the expense appears in the list. |
| `split_mode` | TEXT | Optional, CHECK in ('equal','exact','percent','shares') | How the split was entered, so editing reopens the same mode. Null on rows saved before the Glow redesign; those reopen as exact amounts. |
| `created_by` | UUID | FK -> users.id, Optional | The member who added the expense ("added by" in details). Unchanged by later edits. Null on older rows. A plain FK, so `remove_member()` archives rather than deletes someone who added expenses. |

`base_amount_cents`, `exchange_rate`, `rate_source` and `rate_date` are set
together or not at all (`expenses_conversion_check`; a manual rate has no
date). All null means the expense counts as entered:
either it is in the home currency, or it is a foreign one from before exchange
rates, which counts one for one. See
[calculations.md](./calculations.md#other-currencies).

### Table: `splits`

The most granular table. It breaks down an expense into individual debts.

- **Purpose:** Resolves the Many-to-Many relationship between Expenses and Users.
- **Key Logic:** Every expense has multiple split rows. The sum of `amount_cents` in this table must always equal the `amount_cents` in the `expenses` table to ensure the books balance. Both are in the expense's own currency; people's home-currency shares are derived, not stored.

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK, Default: gen_random_uuid() | Unique identifier for the split line. |
| `expense_id` | UUID | FK -> expenses.id, NOT NULL, ON DELETE CASCADE | Parent transaction. |
| `user_id` | UUID | FK -> users.id, NOT NULL | Person who owes a portion. |
| `amount_cents` | BIGINT | NOT NULL | Individual portion of the debt in cents. |
| `weight` | NUMERIC | Optional, CHECK >= 0 | The percentage or share count typed for this person. Set only for `percent` and `shares` expenses; `save_expense()` rejects it for the other modes. |

A unique index on `(expense_id, user_id)` allows at most one split row per person per expense, so a share can never be counted twice.

### Table: `payments`

Records money actually changing hands between two members, as opposed to a cost
being shared out.

- **Purpose:** lets a debt be closed out rather than sitting in Balances forever.
- **Key Logic:** arithmetically a payment is an expense paid by the payer whose
  entire split lands on the payee — it credits the payer and debits the payee by
  the same amount. It is stored separately so the balance math never depends on
  a synthetic `splits` row that does not mean what a split means. See
  [payments-design.md](./payments-design.md).

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `id` | UUID | PK, Default: gen_random_uuid() | Unique identifier for the payment. |
| `ledger_id` | UUID | FK -> ledgers.id, ON DELETE CASCADE | Group this settlement belongs to. Held directly on the row, unlike `splits`. |
| `payer_id` | UUID | FK -> users.id, NOT NULL | The member who handed money over. |
| `payee_id` | UUID | FK -> users.id, NOT NULL | The member who received it. |
| `amount_cents` | BIGINT | NOT NULL, CHECK (> 0) | Amount settled, in the smallest unit of `original_currency`. |
| `original_currency`| TEXT | NOT NULL, Default: 'CAD' | The group's home currency when the payment was recorded (KNOWN-ISSUES 1.6). Counts at the group's rate after a change. |
| `note` | TEXT | Optional | Free-text note. |
| `created_at` | TIMESTAMPTZ | NOT NULL, Default: NOW() | When the payment happened. Drives ordering in the Activity list. |
| `created_by` | UUID | FK -> users.id, Optional | The member who recorded the payment ("added by" in details). Null on older rows. |

A `payer_id <> payee_id` check constraint prevents paying yourself.

### Table: `link_words`

The 2,048 words that group links are made of, read only by `new_ledger_slug()`.
There must always be exactly 2,048, numbered from 0. Changing one doesn't affect
existing links.

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `n` | SMALLINT | PK, 0 to 2047 | Position, picked by 11 random bits. |
| `word` | TEXT | NOT NULL, UNIQUE | 3 to 8 lower-case letters. |

### Table: `rate_limits`

Running counts for rate limiting. Not linked to any other table, and safe to
empty at any time.

| Field | Type | Attributes | Description |
| :--- | :--- | :--- | :--- |
| `key` | TEXT | PK | What is being counted, for example `write:<hashed address>:<ledger id>`. |
| `tokens` | DOUBLE PRECISION | NOT NULL | Writes left as of `updated_at`. |
| `updated_at` | TIMESTAMPTZ | NOT NULL | When a write was last counted. |

Only `take_tokens()` touches it. It takes one token from every bucket it is given
or none at all, returns the seconds to wait (0 to go ahead), and clears out old
rows as it goes. Only the secret key can execute it. The table is unlogged, so a
database crash empties it.

## Access model

The browser never talks to Supabase. Every read happens in the ledger page's
server component or `/api/v1`, and every write goes through a server action
(`src/app/g/[slug]/actions.ts`, `src/app/create-group/actions.ts`) or, for new
expenses and payments, `/api/v1`. All of them
use one client, `src/lib/server/supabase.ts`, which holds the **secret key**
and therefore bypasses row-level security.

So access control lives in that code, not in policies:

- **The ledger UUID is the credential for writes.** The page gets it by opening
  the word link. Each action takes it
  explicitly and scopes every row it touches to it (`.eq("ledger_id", …)` on
  updates and deletes; the members referenced must belong to it). Passing a
  row id from another ledger does nothing.
- **Every argument is untrusted.** Actions are reachable by a direct POST, so
  each one parses its input with `src/lib/validation.ts` before using it.
- **`GET /api/v1/groups/<id>`** returns a whole group as JSON, for pages running
  from a saved copy. The id is the credential there too.
- **`POST /api/v1/groups/<id>/expenses` and `/payments`** add an entry whose id
  the device made. They use the same checks and rate limits as the actions. 422
  means the entry was refused, 429 and 503 mean try again later.
- **Groups are read by `load_ledgers()`**, which takes a list of ledger ids and
  returns each one with its members, expenses, splits and payments as a single
  JSON value. Read groups through it (`src/lib/server/ledgers.ts`), not with
  table queries: those return at most 1,000 rows and don't say so, which made
  large groups' balances wrong. It lists member columns by name, so private ones
  never reach the browser. Only the secret key can execute it.
- **A link is opened by `open_ledger()`**, which finds the group by the link's
  letters and returns it as `load_ledgers()` does. Links that match nothing count
  against a rate limit, and once a visitor is over it even a right one is refused,
  so the refusal gives nothing away. Only the secret key can execute it.
- **Members are removed by `remove_member()`**, which deletes a member with
  no activity and archives one with any (it tries the delete and falls back on
  the foreign-key violation, so there is no check-then-delete race). Only the
  secret key can execute it.
- **Expenses are saved by `save_expense()`**, a database function that writes
  the expense and its splits in one transaction and re-checks ledger
  membership and that the shares sum to the total. The converted total and
  rate are optional arguments, refused for an expense in the home currency.
  Only the secret key can execute it.
- **The home currency is changed by `change_home_currency()`**, which updates
  only the `ledgers` row: the currency, the first currency and any new rate. It
  refuses a currency the group has no rate for, and does nothing when somebody
  else changed the currency first. Only the secret key can execute it.
- **Groups are created by `create_ledger()`**, which inserts the ledger and
  its initial members in one transaction (the creator first in ledger order)
  and returns both ids. Only the secret key can execute it.
- **New expenses, and undo after deleting one, use `restore_expense()`**, which
  inserts the expense with a given id, timestamps, splits and exchange rate, after
  the same membership and total checks as `save_expense()`. Repeating it is
  harmless. Only the secret key can execute it.

### Row Level Security

RLS is enabled on every table with **no policies**, and the public roles
(`anon`, `authenticated`) have no grants, so the public key can read or write
nothing. Supabase's default grants for future tables are revoked too, so a new
table starts private.

