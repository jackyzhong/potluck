// Load the "Cabin Trip" sample group into the dev Supabase project.
//
//   node scripts/seed-dev.mjs
//   node scripts/seed-dev.mjs --pr 43              a separate copy for testing PR 43
//   node scripts/seed-dev.mjs --pr 40 --extra 402  the same, with 402 more expenses
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY from .env.local (or
// the environment), replaces the sample group, and prints its URL. Safe to
// re-run: the group has a fixed id, so each run deletes it and loads it fresh.
//
// It writes only the columns that exist in supabase/migrations today, straight
// into the tables, so it keeps working before and after the Glow schema
// migration (expenses.split_mode, splits.weight, expenses.created_by).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

// The only project this script may write to. An allow-list on purpose: any
// other URL, including one we have never heard of, is refused.
const DEV_PROJECT_REF = "pooogudusmmfuztxaqfg";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixturePath = resolve(root, "src/lib/glow/fixtures/cabin-trip.json");

function fail(message) {
  console.error(`seed-dev: ${message}`);
  process.exit(1);
}

const { values: options } = parseArgs({
  options: { pr: { type: "string" }, extra: { type: "string", default: "0" } }
});
if (options.pr !== undefined && !/^[1-9]\d*$/.test(options.pr)) fail("--pr takes a pull request number.");
const extra = Number(options.extra);

// Variables already in the environment win over the file, as in Next.js.
try {
  process.loadEnvFile(resolve(root, ".env.local"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
if (!url || !secretKey) {
  fail("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set (see .env.local).");
}

let host;
try {
  host = new URL(url).hostname;
} catch {
  fail("NEXT_PUBLIC_SUPABASE_URL is not a valid URL.");
}
if (host !== `${DEV_PROJECT_REF}.supabase.co`) {
  fail(
    `refusing to run: NEXT_PUBLIC_SUPABASE_URL points at ${host}, not the dev project ` +
      `(${DEV_PROJECT_REF}). This script only ever writes to potluck-dev.`
  );
}

const db = createClient(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

// The fixture's ids ("u-sam") are not uuids, so derive stable uuids from
// them. The same fixture id always maps to the same uuid, which gives the
// group a fixed URL and lets a re-run find and replace what it loaded before.
function uuidFor(fixtureId) {
  const scope = options.pr ? `potluck-seed:pr-${options.pr}` : "potluck-seed";
  const h = createHash("sha1").update(`${scope}:${fixtureId}`).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Equal split in integer cents. Leftover cents go one each to the first
// members in ledger order (docs/calculations.md, "Splitting rules").
function splitEqually(totalCents, memberIds) {
  const base = Math.floor(totalCents / memberIds.length);
  const extra = totalCents - base * memberIds.length;
  return memberIds.map((id, i) => ({ id, cents: base + (i < extra ? 1 : 0) }));
}

function assertCents(value, what) {
  if (!Number.isInteger(value)) fail(`${what} is not an integer number of cents: ${value}`);
}

function check({ error }, what) {
  if (error) fail(`${what} failed: ${error.message}`);
}

const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
const ledgerId = uuidFor(fixture.ledger.id);

// Each pull request gets its own copy, so testing one never disturbs another.
if (options.pr) {
  fixture.ledger.title += ` (PR ${options.pr})`;
  console.log(`Path on the PR's Vercel preview: /ledger/${ledgerId}`);
}

// Extra expenses, for testing a big group. Everyone pays for the same number of
// equal $6.00-a-head expenses, so they cancel out and no balance changes. The
// cap is because old expenses are read back in one page of at most 1,000 rows.
if (!Number.isInteger(extra) || extra < 0 || extra > 900 || extra % fixture.users.length !== 0) {
  fail(`--extra takes a multiple of ${fixture.users.length}, up to 900.`);
}
const firstDay = Math.min(...fixture.expenses.map((e) => Date.parse(e.created_at)));
for (let i = 0; i < extra; i++) {
  fixture.expenses.push({
    id: `e-extra-${i}`,
    payer_id: fixture.users[i % fixture.users.length].id,
    description: `Extra expense ${i + 1}`,
    amount_cents: 600 * fixture.users.length,
    original_currency: fixture.ledger.base_currency,
    created_at: new Date(firstDay - (i + 1) * 3_600_000).toISOString(),
    split: { mode: "equal", participants: fixture.users.map((u) => u.id) }
  });
}

// Ledger order decides who absorbs leftover cents, so make it explicit.
const members = [...fixture.users].sort((a, b) => a.created_at.localeCompare(b.created_at));
const memberIndex = new Map(members.map((u, i) => [u.id, i]));

const expenseRows = [];
const splitRows = [];
for (const e of fixture.expenses) {
  assertCents(e.amount_cents, `${e.description} amount`);
  if (e.split.mode !== "equal") fail(`${e.description}: only equal splits are seeded (got ${e.split.mode}).`);
  const expenseId = uuidFor(e.id);
  expenseRows.push({
    id: expenseId,
    ledger_id: ledgerId,
    payer_id: uuidFor(e.payer_id),
    description: e.description,
    amount_cents: e.amount_cents,
    original_currency: e.original_currency,
    created_at: e.created_at,
    split_mode: e.split.mode,
    created_by: uuidFor(e.payer_id)
  });
  const participants = [...e.split.participants].sort((a, b) => memberIndex.get(a) - memberIndex.get(b));
  const shares = splitEqually(e.amount_cents, participants);
  if (shares.reduce((sum, s) => sum + s.cents, 0) !== e.amount_cents) {
    fail(`${e.description}: splits do not add up to the total.`);
  }
  for (const s of shares) {
    splitRows.push({ expense_id: expenseId, user_id: uuidFor(s.id), amount_cents: s.cents });
  }
}

const paymentRows = fixture.payments.map((p) => {
  assertCents(p.amount_cents, `payment ${p.id} amount`);
  return {
    id: uuidFor(p.id),
    ledger_id: ledgerId,
    payer_id: uuidFor(p.payer_id),
    payee_id: uuidFor(p.payee_id),
    amount_cents: p.amount_cents,
    original_currency: p.original_currency,
    note: p.note,
    created_at: p.created_at,
    created_by: uuidFor(p.payer_id)
  };
});

// Replace: remove the sample group (this run's fixed id, plus any other ledger
// with the same title from an earlier version of the script), children first
// so no foreign key, present or added later, can block it.
async function deleteLedgers(ids) {
  for (const id of ids) {
    const { data: expenses, error } = await db.from("expenses").select("id").eq("ledger_id", id);
    check({ error }, "reading old expenses");
    const expenseIds = expenses.map((e) => e.id);
    // In batches, because the ids go in the request's URL and that has a length limit.
    for (let i = 0; i < expenseIds.length; i += 100) {
      const batch = expenseIds.slice(i, i + 100);
      check(await db.from("splits").delete().in("expense_id", batch), "deleting old splits");
    }
    check(await db.from("payments").delete().eq("ledger_id", id), "deleting old payments");
    check(await db.from("expenses").delete().eq("ledger_id", id), "deleting old expenses");
    check(await db.from("users").delete().eq("ledger_id", id), "deleting old members");
    check(await db.from("ledgers").delete().eq("id", id), "deleting old ledger");
  }
}

const { data: sameTitle, error: lookupError } = await db
  .from("ledgers")
  .select("id")
  .eq("title", fixture.ledger.title);
check({ error: lookupError }, "looking for an existing sample group");
const oldIds = [...new Set([ledgerId, ...sameTitle.map((l) => l.id)])];
await deleteLedgers(oldIds);

check(
  await db.from("ledgers").insert({
    id: ledgerId,
    title: fixture.ledger.title,
    emoji: fixture.ledger.emoji,
    base_currency: fixture.ledger.base_currency,
    simplify_debts: fixture.ledger.simplify_debts
  }),
  "inserting the ledger"
);
check(
  await db.from("users").insert(
    members.map((u) => ({ id: uuidFor(u.id), ledger_id: ledgerId, name: u.name, created_at: u.created_at }))
  ),
  "inserting members"
);
check(await db.from("expenses").insert(expenseRows), "inserting expenses");
check(await db.from("splits").insert(splitRows), "inserting splits");
check(await db.from("payments").insert(paymentRows), "inserting payments");

console.log(
  `Seeded "${fixture.ledger.title}": ${members.length} members, ${expenseRows.length} expenses, ` +
    `${splitRows.length} splits, ${paymentRows.length} payments.`
);
const seeded = await db.from("ledgers").select("slug").eq("id", ledgerId).single();
check(seeded, "reading the group's link");
console.log(`Open it with \`npm run dev\`: http://localhost:3000/g/${seeded.data.slug}`);
