# Feature Specifications: Potluck

This document defines the logic and state transitions for complex features within the Potluck application.

---

## 1. Feature: Group Member Management (MVP)

**Problem:** In Splitwise, an organizer cannot assign an expense to someone who hasn't downloaded the app or created an account yet.
**Solution (current MVP scope):** Any participant with the group link can add a plain named member to the ledger — no email, phone number, or account required. Any member can then be selected as the payer or as a split participant on any expense.

### Logic Flow (as built)
1. **Creation:** From the ledger page, a user opens "Manage Users" and adds a name.
2. **Assignment:** That name immediately becomes selectable as a payer or split participant on any expense in the ledger — there is no separate join or activation step.
3. **No ownership/identity binding:** All members are equivalent, undifferentiated rows tied to the ledger (`is_placeholder` is always `true`). There is no concept of "this browser is Alice" — anyone with the link can add expenses on behalf of anyone in the list.

4. **Renaming:** any member can be renamed from "Manage Users".
   **Names are unique among a group's active members**, ignoring case, because two people with one name can't be told apart. Adding, renaming and restoring all check it. A removed member's name can be used again; restoring them then needs the other one renamed first.
5. **Removing:** removing a member does one of two things, decided atomically by the `remove_member()` database function:
   - **No activity** (not a payer, split participant, payer or payee of any payment): the member is deleted.
   - **Any activity:** the member is **archived** (`users.archived_at` set). They disappear from the payer, split and payment pickers for new records, but stay on every record they are already part of and in the balances, so the books still add up. An archived member can still owe or be owed money, and can still be settled up with: Settle up pre-fills them even though new payments would not offer them.

   Editing an existing expense or payment keeps its archived members in the pickers, so saving the edit cannot silently drop them.
6. **Restoring:** archived members are listed under "Removed" in "Manage Users" and can be restored, which makes them pickable again.

Removing someone never changes anyone's balance. Blocking removal while a member's balance is non-zero was considered and rejected: a mistaken addition would then be stuck in the group until someone settled a debt that should not exist.

This is intentionally simple for the MVP: it covers the core use case (a small trusted group splitting costs) without needing accounts or a join flow.

### Deferred (Post-MVP): "Claiming" / Identity Binding

**Out of scope for now.** The original design explored letting invitees "claim" a placeholder name via Local Storage session binding, tying a specific browser/device to a user row so historical expenses become "theirs." This has been deprioritized in favor of other MVP-critical work (see Split Logic validation and Payments below). The schema already reserves columns for this (`device_token`, `phone_number`, `auth_user_id` — see [db-chart.md](./db-chart.md)), but no app logic uses them yet.

If/when this is revisited, the original flow was:
1. Organizer adds placeholder names (no emails/phones); each defaults to unclaimed.
2. Organizer shares the group URL.
3. A new visitor without a stored session sees "Who are you?" — pick an existing unclaimed name, or add a new one.
4. Picking an existing name "claims" it and links the visitor's device to that user, making their historical expenses visible/editable to them.

```mermaid
graph TD
    A[Start: Visit Group Link] --> B{Existing Session?}
    B -- Yes --> C[Show Group Dashboard]
    B -- No --> D[Screen: 'Who are you?']

    D --> E[Button: Select Existing Name]
    D --> F[Button: Add New Name]

    F --> G[Input Name]
    G --> H[Create New User ID]
    H --> I[Store Session in Local Storage]

    E --> J[Display List of Unclaimed Names]
    J --> K[Select 'Alice']
    K --> L[Update Alice: is_claimed = True]
    L --> M[Link Device ID to Alice User ID]
    M --> I

    I --> C
```

---

## 2. Feature: Split Logic

**Core Principles**
* **Integer Arithmetic:** All calculations occur in the smallest currency unit (cents) to prevent floating-point processing errors.
* **Zero-Friction Default:** New expenses default to an Equal split among all group members.

**Split Modes**

The composer (the right-hand panel, or a full-height sheet on a phone) offers
four modes. The chosen mode is saved on the expense (`expenses.split_mode`),
and percentages and share counts are saved per person (`splits.weight`), so
editing reopens exactly what was entered. Rows saved before the Glow redesign
have no mode and reopen as Exact.

* **Equally:** pick who is included. The total is divided with integer
  division; leftover cents go one each to the first members in ledger order,
  and the composer says who takes them.
* **Exact:** type each person's amount. A helper splits whatever is left
  across the blank rows.
* **Percent:** type a percentage per person; they must total exactly 100.
* **Shares:** whole-number steppers (default 1 each); the total is divided in
  proportion.

Percent and Shares use the largest-remainder method, so every split sums
exactly to the total and the cents go to the largest fractional parts (ties in
ledger order). The arithmetic lives in `src/lib/glow/split.ts` and is shared
by every screen.

**Validation:** each mode shows a status strip ("Fully assigned", "CA$4.00
left to assign", "100% assigned") and the Save button states why it is
blocked until the split adds up. The server re-checks the total, membership
and weights in `save_expense()`.

## 3. Feature: Payments / Settlements

**Core Principle:** a payment is a transfer between two members — it names who
handed money over and who received it. It is not "money off what I owe": every
member's net sums to zero across the group, and crediting nobody would break
that, leaving creditors owed money the app never tells anyone to pay. See
[payments-design.md](./payments-design.md) for the full reasoning.

**Arithmetic.** A payment credits the payer and debits the payee by the same
amount, which is the same shape as an expense whose entire split lands on one
person. For the pairwise view it is an edge in the opposite direction, so the
existing mutual-cancellation step nets it off with no special casing:

* Paying part of a debt leaves the remainder.
* Overpaying reverses who is owed.
* Paying someone you owe nothing makes them your debtor.

**Recording a payment.** Two entry points:

* **Mark paid**, on each row of the Balances tab's settle-up plan. The debt on screen already
  names the payer, the payee and the amount, so the form opens filled in and
  the user only confirms. This is the intended path.
* **Add payment**, in the group header (or the phone action bar, or the P key), for payments that do not match
  a suggested transfer — someone rounded up, paid early, or paid a person they
  did not owe. No amount is validated against what is currently owed, because
  all three of those are legitimate.

With Simplify Debts on, the suggested transfers are not raw pairwise debts.
Settling a simplified transfer is still correct — the arithmetic does not care
— and is the point of simplification.

**Currency.** A payment is recorded in the group's home currency at the time.
If the home currency changes later, the payment keeps its own and counts at the
group's rate (§5). Paying someone back in any other currency is the next step
(see [KNOWN-ISSUES.md](./KNOWN-ISSUES.md) §1.6).

**History.** Payments appear in the Activity ledger alongside expenses, in one
chronological order, tagged "Payment" and phrased from the viewer's side
("Theo paid you", "You paid Priya") with an "in"/"out" impact. A member's balance breakdown gains
"Payments made" and "Payments received" sections, so the four totals shown
still add up to the net above them.

**Editing and deleting.** Selecting a payment opens its details in the right
panel, with Edit and Delete. Deleting asks for confirmation inline, because
removing a settlement puts the debt back, and then offers Undo in a toast.

---

## 4. Feature: The group page (Glow redesign)

The group page was redesigned in November 2026 ("Glow"). The numbers it shows
are defined in [calculations.md](./calculations.md); the logic lives in
`src/lib/glow/` and the components in `src/components/glow/`.

**Viewing as.** There are no accounts, so each device picks which member it is.
The choice is stored per group in `localStorage` (`potluck:viewer:{ledgerId}`)
and every amount and "you" on the page is worded from that member's side.
A first visit with no saved choice asks "Which one are you?". The viewing-as
pill (or the V key) switches member at any time, without refetching, and
lists everyone with what they get back or owe.

**Activity tab.** A hero card with the viewer's net ("You're owed CA$73.54") and
a chip per member for what is owed between the two of them; a "So far" card
with the group's spend, the viewer's share and what they paid; search over
descriptions, names, notes and amounts; filters for Expenses, Payments,
Involving me and "with {name}"; and the ledger, where every row shows its
impact on the viewer and the viewer's running balance after it (always
computed over the full history, so filtering never changes it).

**Balances tab.** Stat tiles (paid, share, payments) that add up to the
viewer's net; the settle-up plan, split into "Involving you" (with Mark paid)
and "Rest of the group", following the group-wide Simplify setting; and an
everyone breakdown that unfolds each member's expenses and shares.

**Adding and editing.** One composer for add and edit, with four split modes
(Equally, Exact, Percent, Shares), live validation, and a line saying how the
expense changes the viewer's balance. "Save and add another" keeps the panel
open. Duplicate opens the composer prefilled from an expense. Deleting an
expense or a payment asks inline, then offers Undo in a toast.

**Layout.** On desktop, details and the composers open in a right-hand panel
(a drawer on narrower screens); on phone they open as bottom sheets, with Add
payment and Add expense in a bar at the bottom.

**Keyboard (desktop).** N add expense, P add payment, / search, J/K next and
previous row (or person on Balances), Enter open, E edit, D toggle Simplify
(Balances), 1/2 switch tab, V viewing-as menu, Esc close the panel or clear
the search, ⌘↵ save in a composer.

**Theme.** Light, dark, or follow the system (the default), chosen from the
viewing-as menu and stored on the device.

**Other pages.** `/` is the landing page (its screenshots show the made-up
Cabin Trip group; see `scripts/landing-screenshots/README.md`).
`/create-group` creates a group together with its first members in one step.
`/groups` lists the groups this device has visited (kept in `localStorage`,
up to 50).

---

## 5. Feature: Expenses in other currencies

**Principle:** a group has one **home currency** at a time, and every balance is
in it. It is chosen when the group is created and can be changed whenever the
group likes. An expense can be entered in any of the 51 currencies in
`src/lib/currencies.ts`; it is converted when it is saved, and the result is
stored with it.

**Adding one.** The currency pill in the composer opens a searchable list, with
the home currency and the ones the group already uses at the top. Picking
another currency adds a "Counts as CA$ 44.31" row under the amount, with the
rate and its date ("1 CAD = 112.84 JPY · today's rate"). The split is entered
in the currency that was paid; the line about the viewer's balance is in the
home currency.

**The rate** is the published one for the expense's date, looked up live from
[Frankfurter](https://frankfurter.dev), which blends central banks' reference
rates. It is free and needs no key. A date in the future gets the newest rate.

**Typing the total instead.** Card companies don't use the published rate, so
"Counts as" can be typed over with what the statement says. It is then marked
"set by hand". A typed total more than 25% away from the published one gets a
"Check this total" note, which never blocks saving. If the rate can't be
fetched, typing the total is also the way to save anyway.

**Editing keeps the rate.** Opening a group never looks up a rate, so saved
balances don't move. Editing an expense keeps its rate too:

| What changed | What happens to the rate |
| :--- | :--- |
| Description, payer, split | Nothing. The stored total stays to the cent. |
| Amount | The new amount is converted at the stored rate. |
| Date | A published rate is looked up again for the new date. A typed total stays. |
| Currency | Looked up for the new currency. Changing it to the home currency removes the rate. |
| "Use the Sep 18 rate" pressed | Replaces a typed total, or 1:1, with the published rate. |

Changing something back before saving brings the stored rate back. Undo after a
delete restores the rate exactly. Duplicate starts a new expense in the same
currency at today's rate.

**Showing one.** The ledger shows the home-currency total with the original
amount beneath it; details lead with the original amount, then what it counts
as and why. Search finds an expense by either amount, or by currency code.

**Changing the home currency.** Press the currency beside "Group spent", or
"Group currency" in the menu under your name. Pick a currency, see what your
balance and the group's total become, and press "Change to USD". It changes for
everyone in the group, and open pages follow.

* **Nothing recorded is rewritten.** Expenses and payments keep the amount and
  currency they were entered in, so changing back gives exactly the figures
  there were before.
* **The rate is the group's own.** It is looked up the first time the group uses
  a currency, then kept, so balances don't move from day to day and going there
  and back costs nothing. "Use today's rate" looks it up again, for example when
  the group gets home weeks later.
* **What was paid in the new currency counts as exactly that.** US$50 is US$50
  in a group that has changed to USD.
* **A form that was open during a change** keeps the currency it was opened in,
  and is saved in it. So does an entry waiting to be sent (§12).
* It needs a connection.

**Old expenses.** A foreign expense saved before rates existed still counts one
for one, and says so (KNOWN-ISSUES §1.7).

**Trust.** The browser only says *which* rate to use. The server looks the
published rate up itself when saving, and reads a kept one from the database, so
the preview on screen is never what gets stored.

The arithmetic is in [calculations.md](./calculations.md#other-currencies) and
the code in `src/lib/glow/conversion.ts` (pure) and `src/lib/server/rates.ts`
(the lookup, and the only file to change to use another source).

---

## 6. Feature: Rate limiting

**Principle:** a person never notices it, and nobody is ever told they have a
daily limit on expenses. It is there for scripts.

Every limit is an allowance that is spent one write at a time and refills
steadily, so quick bursts are fine. A write must fit in every allowance it counts
against.

| What | Counted per | At once | Refills |
| :--- | :--- | :--- | :--- |
| Add or edit an expense, payment, member or setting | IP address + group | 20 | 1 per 5 s |
| Delete an expense or payment, or remove a member | IP address + group | 10 | 1 per 10 s |
| Undo a delete, restore a member | IP address + group | 10 | 1 per 5 s |
| Adding, editing and deleting, everyone together | Group | 60 | 1 per 2 s |
| Adding, editing and deleting, across groups | IP address | 40 | 1 per 5 s |
| All writes | IP address | 1,000 | 1,000 a day |
| Create a group | IP address | 5 | 1 per 10 min |
| Exchange rate preview | IP address | 30 | 1 per 2 s |
| Open a link that matches no group | IP address | 20 | 1 per 10 s |

* **When it triggers,** the form says "That's a lot at once. Try again in 8
  seconds." and keeps what was typed.
* **Undo** doesn't count against the group's shared allowance, so other people
  can't hold it up. When an Undo fails for any reason, the message offers "Try
  again", because the deleted row exists nowhere else.
* **If the counting fails,** writes are allowed. Anything that costs money per use
  must not rely on that.
* **Privacy:** IP addresses are stored only as a keyed hash. An IPv6 visitor is
  counted by their /64 network.

The limits are in `src/lib/rateLimit.ts`. The counting is the database function
`take_tokens()`, called through `src/lib/server/rate-limit.ts`.

---

## 7. Feature: Word links

A group's address is four random words, like `/g/otter-lantern-maple-brave`, so
it can be read out, retyped and recognised.

* **Typing one in:** case doesn't matter, and spaces, underscores or nothing at all work in
  place of the hyphens. The page then moves to the usual form of the address.
* **Old links** (`/ledger/<UUID>`) keep working and forward to the words, with
  whatever they had open.
* **Security:** the link is the group's only password. Four words from a list of
  2,048 make 2^44 (about 18 trillion) links, chosen with secure randomness. A visitor
  gets 20 wrong links, then one more every 10 seconds, so with 10,000 groups in
  existence one address would need centuries to hit any of them. Group pages ask
  search engines not to list them.
* **The words** are common ones, mostly from the BIP-39 list, which was made for
  writing down. Unpleasant words, filler and US-only spellings were taken out;
  food, plants and animals were added.

The words are made by the database (`new_ledger_slug()`), and
`src/lib/groupLink.ts` reads what people type.

## 8. Feature: Live updates

When someone changes a group, everyone else looking at it sees the change about
a second later, without reloading.

How a change reaches another page:

1. The server saves it. Triggers in the database raise the group's
   `revision` number.
2. After replying, the server sends an empty "changed" message over Supabase
   Realtime (`src/lib/server/live.ts`).
3. Every open page (`LiveUpdates.tsx`) asks `GET /api/revision` for the number,
   and loads the group's rows again (`GET /api/v1/groups/<id>`) only when it is
   higher than the one on screen.

* **The message carries nothing.** Browsers still can't read the database, and a
  faked message only causes one small check. The channel is named with a keyed
  hash, because the group's id is what lets someone edit it.
* **Why the rows come as JSON:** Next.js's own refresh loads the whole page again
  when it fails (no signal, a slow line), and a half-typed expense goes with it.
  When this fails, the page stays as it is and looks again later.
* **Without messages:** pages also look when you come back to the tab or back
  online, and once a minute while messages aren't getting through.
* **Hidden tabs** disconnect after 30 seconds, because the free plan allows 200
  connections at once.

**Two people editing the same thing.** Each expense and payment has a `version`
that goes up with every edit, and a save says which version it started from. If
someone else got there first, the save is refused with an explanation, and
pressing Save again replaces their version. What you are typing is never
replaced by an update. If the thing you are editing is deleted, a form with
unsaved changes says so, stays until you close it,
and asks whether to discard it.
## 9. Feature: Copy for AI

**Principle:** people already have AI apps that read receipts well. Potluck
copies a prompt they can paste into any AI chat alongside a receipt photo, and
the AI answers with a link that opens the Add expense form already filled in.
Nothing is saved until the person checks it and presses Save.

* **Copying the prompt.** In the Add expense panel (new expenses only), "Copy
  for AI" copies the active member names, home currency, today's date, rules
  for splitting tax and tip in proportion, and the group's link format. The
  help text notes that the prompt includes the group's link, which gives access
  to the group.
* **The link format.** Data travels in the URL fragment (`#add=1&what=...&total=...&currency=...&date=...&paid=...&split=...`,
  or `for=...` for an equal split between some people), so receipt details are
  never sent to the server or its logs. Every field except `add=1` is optional.
* **Opening a link.** The group page reads the fragment on load and on
  `hashchange`, fills the Add expense composer, opens the panel, and removes
  the fragment so reloading doesn't fill it in again. If a form already has
  unsaved input, it asks "Discard…?" first.
* **Untrusted input.** Unknown names, bad dates, unsupported currencies, bad
  amounts, malformed encoding and overlong descriptions are ignored rather than
  failing, and plain-English notes in the form list anything that was skipped.
  Exact splits that don't add up to the total are left for Exact mode to flag.

The prompt builder and fragment parser live in `src/lib/glow/aiLink.ts` (pure);
the page listener is `src/components/glow/useAiLinkPrefill.ts` and the button
is `src/components/glow/CopyForAi.tsx`.

## 10. Feature: Installed app

Potluck can be put on a phone's Home Screen, where it opens full screen with its
own icon. There is nothing to download from a store.

- **iPhone:** open a group in Safari, tap Share, then Add to Home Screen. The
  "Your groups" page says so, until it is dismissed.
- **Android and desktop Chrome** offer it themselves.

**Its list of groups starts separately.** iPhone keeps an installed app's storage
apart from Safari's, so the app can't see the groups or the "which one are you"
choice made there. Two things make up for it:

- Installing from a group's page brings that group along. Each group has its own
  manifest (`/g/<words>/app.webmanifest`), whose start address carries the words.
- "Open another group" on the "Your groups" page takes four words or a whole link.
  It is also needed because a link tapped in a chat opens Safari, not the app.

The icon is drawn in `public/icons/icon.svg`; `node scripts/make-icons.mjs`
makes the sizes from it.

**An installed app belongs to its web address.** If Potluck moves to a domain of
its own, people have to install it again ([roadmap.md](./roadmap.md) §8).

## 11. Feature: Reading offline

Every group on the "Your groups" list can be opened without a connection, with
its balances, breakdowns and details. A line at the top says "No connection" and
when the copy was saved. It catches up by itself once the server answers.

**What is kept in the browser**

| What | Where | When it's used |
| :--- | :--- | :--- |
| Two pages (`/offline`, `/groups`) and their scripts, styles and fonts | Cache storage, by the service worker | When a page can't be loaded |
| Each group's rows, as the server sent them | IndexedDB (`src/lib/offline/`) | By `/offline` and the group list |

Balances aren't stored. The browser works them out from the rows, as it does online.

**When a saved copy is shown.** The network always goes first. The saved copy is
used when the request fails, or when it has taken 3 seconds: a phone with one bar
often doesn't fail, it just hangs. `/offline` is shown *at the group's own
address*, so reloading tries the real page again.

**Keeping it fresh.** A group is saved whenever its page opens or updates. Opening
"Your groups" also downloads the ones that have changed since they were saved,
found by comparing revision numbers.

**New versions.** Each build gives the service worker a new cache name, so
browsers download that build's files and delete the old ones. Files download
completely or not at all.

**Turning it off.** Build with `OFFLINE_OFF=1` and each browser deletes its saved
pages and goes back to plain web pages the next time it opens Potluck.

It is off under `npm run dev`. To try it: `npm run build && npm start`, open a
group, then stop the server and reload.

## 12. Feature: Adding offline

A new expense or payment is never lost to a bad connection. If it can't be sent,
Potluck keeps it on the device, shows it as "waiting to send", counts it in the
balances, and sends it when there is a connection again.

**How an entry gets saved**

1. The browser gives it an id and puts it in the outbox, a list in the browser's
   database (`src/lib/offline/outbox.ts`). That comes first, so closing Potluck
   while it says "Saving…" loses nothing.
2. It is sent to `POST /api/v1/groups/<id>/expenses` (or `/payments`). With no
   answer in 8 seconds, or no connection, the form closes and the entry waits.
3. What is waiting is sent oldest first when the connection returns, when
   Potluck is opened or looked at again, and every 15 seconds in between.
4. A sent entry leaves the outbox only when this device has loaded rows that
   include it, so it can't vanish if the connection drops in between.

**Sending twice is safe.** A phone often can't tell "it never arrived" from "it
arrived and the reply was lost". Because the id is made on the device, the server
recognises an entry it already has and answers "saved" without adding another.

**When the server says no**, for example because somebody in the split was
removed meanwhile, the entry stops counting in the balances. A notice shows it
with the reason, and offers Try again and Delete.

**One that can't go doesn't hold up the rest.** If the server can't take an entry
now, for example because the exchange rate service is down, the others are sent
and it is tried again later. Only "too many at once" (429) pauses everything.

**Foreign expenses** can't look up a rate offline. They use the last published
rate the group used for that currency, marked as an estimate, and the server
looks up the real one when they are sent. Balances can move slightly then.

**What it doesn't do**

* Editing, deleting and changing members still need a connection. Two people
  changing the same thing apart from each other needs somebody to choose, which
  is left for the iPhone app ([roadmap.md](./roadmap.md) §6).
* It can't send while Potluck is closed. Safari has no way to do that.
* A waiting entry is on one device only, and is gone if that browser's data is
  cleared. Potluck asks the browser to keep it.
