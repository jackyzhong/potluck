# Potluck 🍲
**The frictionless way to split group expenses.**

Potluck is a lightweight web utility designed to solve the "barrier to entry" problem found in modern bill-splitting apps. It allows groups to track expenses and settle debts instantly via shared links, without requiring app downloads or mandatory account registration.


## The Mission
Most bill-splitting apps have become bloated with intrusive ads, daily transaction limits, and high-friction onboarding. **Potluck** is built on the philosophy of "Disposability"—an app that is there when you need it for a trip or a dinner, and stays out of your way when you don't.

### Core Value Propositions:
* **Zero-Friction Onboarding:** Share a unique URL; invitees join and log expenses in seconds.
* **Placeholder Identity:** Organizers can add names to the ledger immediately; users "claim" their profiles later.
* **Audit-Ready Accuracy:** Built with financial integrity in mind, utilizing integer-based currency math to prevent rounding errors.
* **Any Currency:** Add expenses in what you paid; balances stay in the group's home currency, at a rate fixed when the expense was added. Change the home currency at any time, and change it back.
* **Debt Simplification:** A built-in algorithm minimizes the total number of transactions required to settle up.

## Tech Stack
* **Framework:** [Next.js](https://nextjs.org/) (React)
* **Styling:** [Tailwind CSS](https://tailwindcss.com/)
* **Backend-as-a-Service:** [Supabase](https://supabase.com/) (PostgreSQL)
* **State Management:** Word links (`/g/four-random-words`) & LocalStorage
* **Deployment:** [Vercel](https://vercel.com/)

## Running it

Create `.env.local` with:

```
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=<secret key>
SUPABASE_PUBLISHABLE_KEY=<sb_publishable_… key>
```

The secret key is in the Supabase dashboard under **Project Settings → API Keys**: either a `sb_secret_…` key or the legacy `service_role` key works. It never reaches the browser. All database access happens in server code, and the public key has no table access at all. The publishable key is on the same dashboard page and is only used to listen for live updates; without it, open pages check for changes once a minute instead. Set the same three variables in Vercel, each environment with its own project's keys.

```
npm install
npm run dev
npm test
```

Exchange rates come from [Frankfurter](https://frankfurter.dev), which needs no key or setup.

Schema changes go in [`supabase/migrations/`](./supabase/migrations/).

## Local setup

Point `.env.local` at the **dev** Supabase project, never production:

| Project | Ref | Use |
|---|---|---|
| `potluck-dev` | `pooogudusmmfuztxaqfg` | Local dev, seeding, migrations under test, Vercel Preview |
| `Potluck` (production) | `xjkvjfmdljdpynlumszz` | Production only |

Check it before running anything. The script confirms the file points at dev and that the key works there, without printing the key:

```
node scripts/check-dev-env.mjs
```

Load the made-up "Cabin Trip" sample group into dev (safe to re-run; it prints the group's URL):

```
node scripts/seed-dev.mjs
```

In a git worktree, copy `.env.local` from the main checkout first; worktrees don't get one.

## Project Documentation
This project is built with a "Documentation First" approach. Explore the internal specs below:

* **[Product Requirement Document (PRD)](./docs/PRD.md):** The vision, user stories, and success metrics.
* **[Architecture](./docs/architecture.md):** How it fits together, and the reasoning behind the main decisions.
* **[Database Schema (DB Chart)](./docs/db-chart.md):** The relational data model and entity relationships.
* **[Feature Specifications](./docs/features.md):** Deep dives into app logic and design decisions.
* **[Calculations](./docs/calculations.md):** How every balance, impact and split on the group page is computed.
* **[Known Issues](./docs/KNOWN-ISSUES.md):** The running log of what's broken or missing.  