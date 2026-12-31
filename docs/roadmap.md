# Roadmap

Drafted 2026-12-28. This is a plan: nothing here is built unless it says so.
What is built is in [features.md](./features.md); what is broken is in
[KNOWN-ISSUES.md](./KNOWN-ISSUES.md).

## Order of work

| # | Work | Size | Needs first |
| :-- | :--- | :--- | :--- |
| 1 | Rate limiting: **built**, except the firewall rule (KNOWN-ISSUES 2.5) | Small | – |
| 2 | Word links: **built** | Small–medium | 1 (it protects against guessing) |
| 3 | Live updates: **built** | Small–medium | – |
| 4 | AI receipts: an MCP server. The "Copy for AI" link is shelved (PR 46) | Medium | 1 |
| – | **Buy a domain** (section 8) | Tiny | Do it before 5 at the latest |
| 5 | Email accounts and claiming | Large | 1, and a domain |
| 6 | Households: reset link, recurring expenses | Medium | 2, and 5 for access control |
| – | Installing it, and offline reading and adding on the web: **built** (section 6) | Medium | – |
| 7 | iPhone app with offline | Large | A versioned API (from 4); better with 5 |

Decided by the owner on 2026-12-28: the rate limits below; claiming a name
doesn't lock it, and names stay unique within a group; email first, phone later, for Canada
and the US; iPhone only, no Android for now; links made of words.

**One shared piece of groundwork, partly done.** Next.js server actions only suit
our own web page: an MCP server and an iPhone app need a stable HTTP API. Adding an
expense or payment and reading a group now have one (`/api/v1/groups/<id>`), with
the code in `src/lib/server/writes.ts`. Edits, deletes and member changes are still
server actions. When the MCP server or the app starts, move those the same way, so
that all of them call the same code with the same checks and limits.

## What people dislike about the other apps

From public App Store reviews (US, Canada, UK), fetched 2026-12-28. Counts are
keyword matches, so treat them as approximate.

- **Splitwise: the daily limit.** Of 621 reviews from 2026, 267 gave 1–2 stars.
  About a quarter of those mention the cap on adding expenses. Recent ones say
  "Max of 4 entries per day is simply not useable" and "Used to be able to add up
  to 20". Prices, upgrade prompts, ads and the newer Splitwise Pay are the other
  recurring themes.
- **tricount: balances people don't trust.** Only 8 low reviews from 2026, but 6
  say the maths was wrong. An older complaint is that it doesn't show *why*
  someone owes money.
- **Splid and Settle Up: mostly liked.** Splid advertises no sign-up and offline
  use; Settle Up advertises offline with sync. Offline is expected of an app in
  this category, not a bonus.

What that means for Potluck:

1. Never show anyone a daily expense limit. Rate limits must be invisible to a
   real person.
2. Correct balances with visible working are the thing to be known for. The
   breakdown already does this.
3. Accounts stay optional forever.

---

## 1. Rate limiting

**Built.** [features.md](./features.md) §6 describes it as it is; this is the
reasoning. Still to do: the firewall rule, and keeping deleted rows for 30 days.

### Why not a flat "one write every 5–10 seconds"

The pace is right as an average, but as a fixed gap it blocks normal use:

- Undo, seconds after a delete.
- Adding eight members one after another.
- Pressing Mark paid on several debts while settling up.
- A cabin or restaurant where everyone shares one Wi-Fi address.
- Later: an offline phone sending ten saved expenses at once, or an AI adding
  several receipts.

**Use a token bucket instead.** Each person has an allowance that refills at one
write every 5 seconds, and can save up a burst. A person never notices; a script
hits the wall within seconds.

### Limits

| What | Counted per | Burst | Refills |
| :--- | :--- | :--- | :--- |
| Add or edit an expense, payment, member or setting | IP address + group | 20 | 1 per 5 s |
| Delete an expense, payment or member | IP address + group | 10 | 1 per 10 s |
| Undo a delete | IP address + group | 10 | 1 per 5 s |
| All writes, everyone in the group | Group | 60 | 1 per 2 s |
| All writes, every group | IP address | 40 | 1 per 5 s, and 1,000 a day |
| Create a group | IP address | 5 | 1 per 10 min |
| `GET /api/rate` | IP address | 30 | 1 per 2 s |
| Request a sign-in code (section 4) | Phone, IP address, whole app | see section 4 | |

- **Deletes are slower on purpose.** Someone with the link could wipe a
  100-expense group in seconds today. This makes it about 15 minutes. The real
  fix is keeping deleted rows for 30 days so they can be restored; it also
  makes offline sync possible (section 6), so do it with whichever comes first.
- **The daily cap is for storage.** One expense can carry 200 split rows, and
  Supabase's free plan includes 500 MB.
- After accounts exist, count signed-in people by account instead of IP address.

### How it works

- **In the database.** A `rate_limits` table and one function,
  `take_tokens()`, called before each write. It checks all the buckets in one
  round trip and is safe when requests arrive together. An in-memory counter
  would not work, because Vercel runs many copies of the server. Redis would,
  but adds a vendor for no gain at this size.
- **In front of the app.** Vercel's firewall can stop floods before they cost
  anything. The Hobby plan includes one rate-limit rule per project (fixed
  window, 10 s to 10 min, counted by IP). Use it as a wide net over the whole
  site, starting around 300 requests a minute, and log for a few days before
  blocking.
- **Identity.** On Vercel, `x-forwarded-for` can't be faked by the visitor. Store
  a keyed hash rather than the address, and count IPv6 by its /64 block.
- **When it triggers:** "That's a lot at once. Try again in 8 seconds.", with
  what was typed kept in the form.
- **If the limiter itself breaks,** let expense writes through, but refuse
  sign-in codes, because those cost money.

---

## 2. Live updates

**Built.** [features.md](./features.md) §8 describes it as it is; this is the
reasoning. "Live" and "offline"
solve different problems, and Potluck should have both: live for people looking
at the same group at once, offline for no signal.

1. **Refresh on return.** Reload the group's data when the tab regains focus.
   Tiny, needs no new service, and covers most real cases.
2. **Live.** After each write, the server sends an empty "something changed"
   message over Supabase Realtime, and open pages fetch the new data. The design
   is in [HANDOFF.md](./HANDOFF.md), priority 3. Additions to it:
   - Send with `channel.httpSend()` inside Next's `after()`, so saving doesn't
     wait for it.
   - Name the channel with a hash of the group id. The id is the key to edit the
     group, so it shouldn't double as a channel name.
   - Wait about half a second before refreshing, so a burst causes one reload.
   - Never replace what someone is typing. If the expense they have open was
     changed or deleted by someone else, say so when they save.

**Limits:** the free plan allows 200 people connected at once and 2 million
messages a month. Disconnect tabs that are in the background, and fall back to
refresh on return when the limit is reached.

---

## 3. Receipts through people's own AI

**Agreed: no receipt scanning on our side.** Splitwise sells it in Pro, and
Spliit's version needs an OpenAI key and image storage. Reading the receipt is
the part people's AI apps already do well.

**The catch:** an MCP server alone reaches few people. Someone has to use an AI
app, and set up a connector in it. Claude allows custom connectors on every plan,
one on Free. OpenAI documents full custom MCP support only for Business,
Enterprise and Edu. So build it in this order:

1. **"Copy for AI" (no setup, works with any AI). Shelved:** it was built in
   PR 46, but copying a link between apps felt clunky. A button in the group copies
   a prompt with the member names, the currency and a link format. The person
   pastes it with a photo of the receipt; the AI answers with a Potluck link that
   opens the Add expense form already filled in. They check it and press Save.
   Duplicate already opens the form filled in, so most of this exists.
2. **MCP server, by group link.** One address, `/api/mcp`, no sign-in: the person
   gives the AI their group link, which is already the key to the group.
   - `get_group`: members, currency, recent expenses.
   - `add_expense`: the four split modes that exist now.
   - `add_itemized_expense`: items, who had each one, tax and tip. **Our code does
     the arithmetic, not the AI.**
   - `get_balances` and `record_payment`.
   - No delete or edit at first. Each write carries a key so a retry can't add it
     twice, and the expense is marked "added with AI" in the details.
3. **MCP server, signed in.** After accounts: "add this to the Japan trip" with
   no link. Supabase Auth can act as the sign-in server for MCP at no separate
   charge.

Itemised splits would also be useful by hand: a fifth split mode, "By item",
could follow with the same arithmetic.

---

## 4. Accounts and claiming

### What an account is for

Nobody needs one. The pitch is "keep your groups on every device".

There is a real problem behind that today: the list of groups and the "which one
are you" choice live only in the browser. **Safari deletes that storage after 7
days of browser use without a visit to the site**, so iPhone users can lose their
list (KNOWN-ISSUES 4.4).

### Signing in: email first

1. Enter an email address.
2. An invisible bot check, then the limits below.
3. A 6-digit code arrives. A code rather than a link, because a link opens in
   whichever browser the mail app uses, which is often not the one they were in.
4. The code is checked, and a long-lived sign-in cookie is set.

| Rule | Value |
| :--- | :--- |
| Code lifetime | 10 minutes (Supabase defaults to an hour; NIST's maximum is 10 minutes) |
| Wrong guesses | 5 per code, then a new code |
| Send again | After 60 seconds |
| Per address | 5 codes a day |
| Per IP address | 5 codes an hour |

**Needs:** Supabase Auth, and our own email sender with a domain to send from.
Supabase's built-in sender allows 2 emails an hour, on every plan.

**Phone later, Canada and the US only.** It costs $0.05 per successful sign-in
plus $0.0083 per US text with Twilio Verify, so about $58 per 1,000 sign-ins
before carrier fees, and unfinished attempts still pay for the text. It would be
added to an existing account, so nobody has to start again. Bots requesting codes
to premium numbers is the classic way to get a surprise bill, hence the two
countries and a cap for the whole app (30 an hour to start). Email has no country
limit; there is nothing to gain from one.

### Claiming a name

`users` holds one row per person *per group*, and already has `auth_user_id`.
One account links to many of those rows, at most one per group.

1. After signing in: "You're **Alice** in Cabin Trip and **Alex** in Japan 2026.
   Are these you?" It is built from this device's choices, and each can be
   unticked, because phones get shared.
2. On another device, signing in brings back every claimed group.
3. In a group nobody on this device has opened: "Which one are you?" as now, with
   claimed names shown as taken.

**What claiming changes for everyone else: very little.** Recommended rules:

- Anyone with the link can still add expenses for anyone, as today. Locking a
  claimed person out of other people's entries would break the main promise.
- Nothing is locked: anyone with the link can still rename or edit, as today.
- A member already linked to an account can't be taken over by another one.
- Names stay unique within a group, so two people called Alex pick different ones.
- Payments and expenses show who added them, marked when that person is signed in.
- Later, an optional group setting: only signed-in members can make changes.

### The awkward cases

| Case | What happens |
| :--- | :--- |
| Someone claims the wrong name | They can release it. Another signed-in member can also flag it, which releases it after a day unless the owner objects. |
| One person is in the group twice | A merge tool that adds the two shares together. Splitwise makes you edit every shared expense first, and its merge can't be undone. |
| New email or phone | Prove the new one while signed in. |
| **Recycled number** (once phones exist) | About 35 million US numbers are given up each year and most are reassigned. After 90 days without use, on a new device, ask "Are you Alice?" before showing any groups. "No" starts a fresh account and unlinks the old one. |
| Deleting the account | Names go back to being plain names; the books don't change. Apple requires this inside the app. |
| Inviting by phone or email | Not building it. It means storing and texting people who never agreed. Instead, a personal link that already knows it's Alice. |

**Data to add:** a `profiles` table, a unique rule on (`ledger_id`,
`auth_user_id`), and functions to claim, release and merge. Remove the unused
`users.phone_number`: a number belongs to the account, not to each group, and it
must never reach other members' browsers.

---

## 5. Households and ongoing groups

A group can already run forever, so accounts aren't strictly needed to start one.
They are needed for the household problem that matters most: **when a roommate
moves out, they still have the link, and the link can't be changed.**

1. **Large groups.** Balances used to break after a few hundred expenses. Fixed,
   but the page still draws every row, so add "show older" when one gets slow.
2. **Reset link.** Picks new words for the link (section 7) and turns the old one
   off. Signed-in members keep access; everyone else needs the new link.
3. **Recurring expenses.** Rent, internet, streaming. A daily job creates each
   one as an ordinary expense that can be edited, with "repeats monthly" shown.
   Bills that vary arrive as a draft waiting for an amount.
4. **Default split.** For rent split by room size, remembered per group.
5. **Month view.** Filter and total by month, plus CSV export. tricount removed
   its export, and Splitwise reviews ask for it.
6. **Reminders,** opt-in and rare. Reviews complain about Splitwise's.

---

## 6. iPhone app and offline

### Swift or Kotlin?

**Swift, with no Kotlin for now.**

| Option | For | Against |
| :--- | :--- | :--- |
| **Swift (recommended)** | Truly native. App Clips open a group link without installing anything, which suits a link-first product. | Split and balance code must be rewritten once. |
| React Native (Expo) | Reuses our tested TypeScript, and covers Android as well. | Less native; App Clips and widgets still need Swift. |
| Kotlin Multiplatform | Stable, including its interface toolkit on iPhone. | A third language, and it pays off mainly when Android comes first. |

Android is out of scope for now, and those users keep the web app. If it matters
later, Swift now has an
official Android SDK (since Swift 6.3), and Skip, which turns SwiftUI into an
Android app, became free and open source this year.

The rewrite risk is manageable: `src/lib/glow/fixtures/` has inputs with
expected answers, so the Swift code can be tested against the same file.

### Offline

**On the web: built.** The site can be installed, groups can be read offline, and
new expenses and payments can be added offline ([features.md](./features.md)
§10–12). The first plan was to stop at reading, because Safari can't send
changes in the background and may clear its storage. Adding was included after all:
it can't conflict with anybody else's change, and losing signal at a restaurant
is the case that matters most. Both limits still hold, so the page says when
an entry is only on this device. Editing and deleting offline wait for the app.

**In the app:** full offline.

- Every group is stored on the phone, and all screens read from there.
- Changes are saved immediately, marked "waiting to send", and sent in order when
  there is signal.
- The phone picks each new expense's id, so sending twice can't create two.
  `/api/v1/groups/<id>/expenses` already works this way.
- **Two people edit the same expense:** the second one is asked which to keep.
  Never merge amounts silently. Expenses and payments have a version number,
  which the web app uses for this.
- **Deletes** need to be remembered rather than erased, or a phone that was
  offline would bring them back.
- **Foreign expenses** use the last known rate, marked as an estimate, and get
  the real one when sent.

### Apple's rules that affect us

- A wrapped website is rejected, so it has to be a real app (4.2).
- It must work without signing in (5.1.1), and offer account deletion.
- Phone or email sign-in of our own doesn't require Sign in with Apple. Adding
  Google would mean offering a privacy-focused option as well (4.8).
- Later, the iPhone can read receipt text on the device for free, which would
  bring scanning back with no server to run.

---

## 7. Word links

**Built.** See [features.md](./features.md) §7. It uses 2,048 words rather than
the 4,000 first planned: they are easier to remember, and the limit on wrong links
more than makes up for the smaller number.

**For Reset link (section 5):** changing the words is not enough by itself. The
group's UUID also opens it, through old links and in every server action, and
anyone who has opened the group has seen it. Resetting has to stop the UUID from
granting access too.

## 8. A domain

Potluck doesn't have one yet. These need it:

- **Email sign-in** (section 4). Codes have to be sent from a domain we own.
- **The iPhone app** (section 6). Links open the app only from a domain set up for it.
- **The installed web app** (features.md §10). It belongs to the address it was
  installed from, so moving means installing it again.
- **Links people keep.** Moving to a domain later means the current address has to
  go on forwarding for as long as anyone has an old link.

**When:** before starting accounts at the latest. Earlier is better for the last
point, because every link shared until then uses the old address. Then: add it in
Vercel, make the old address forward to it, and set up email sending.

## Sources

- Reviews: Apple's public review feed for Splitwise, tricount, Splid and Settle Up.
- Splitwise help: [adding someone by name only](https://splitwise.uservoice.com/knowledgebase/articles/206028-why-do-i-have-to-add-friends-in-order-to-use-split),
  [merging accounts](https://splitwise.uservoice.com/knowledgebase/articles/493591-how-can-i-merge-two-separate-accounts-or-email-add)
- Spliit: [README](https://github.com/spliit-app/spliit)
- Supabase: [phone sign-in](https://supabase.com/docs/guides/auth/phone-login),
  [auth limits](https://supabase.com/docs/guides/auth/rate-limits),
  [Realtime limits](https://supabase.com/docs/guides/realtime/limits),
  [MCP sign-in](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication),
  [plans](https://supabase.com/docs/guides/platform/billing-on-supabase)
- Vercel: [rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting),
  [request headers](https://vercel.com/docs/headers/request-headers)
- Twilio: [Verify pricing](https://www.twilio.com/en-us/verify/pricing)
- NIST: [SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html), section 3.1.3
- Princeton: [recycled phone numbers](https://recyclednumbers.cs.princeton.edu/)
- WebKit: [7-day storage limit](https://webkit.org/tracking-prevention/)
- Claude: [custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp);
  ChatGPT: [custom MCP servers](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt)
- Apple: [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- Swift: [6.3 release](https://www.swift.org/blog/swift-6.3-released/); [Skip is free](https://skip.dev/blog/skip-is-free/);
  [Compose Multiplatform on iOS](https://blog.jetbrains.com/kotlin/2025/05/compose-multiplatform-1-8-0-released-compose-multiplatform-for-ios-is-stable-and-production-ready/)
