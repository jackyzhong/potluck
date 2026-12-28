import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAiFragment, buildAiLink, buildAiPrompt, parseAiFragment, type AiMember } from "./aiLink.ts";
import { LIMITS } from "../validation.ts";

const CABIN_MEMBERS: AiMember[] = [
  { id: "u-sam", name: "Sam" },
  { id: "u-priya", name: "Priya" },
  { id: "u-marco", name: "Marco" },
  { id: "u-lena", name: "Lena" },
  { id: "u-theo", name: "Theo" },
  { id: "u-nadia", name: "Nadia" }
];

test("round trip: buildAiLink -> parseAiFragment reproduces an exact split expense", () => {
  const link = buildAiLink("https://potluck.example/g/cabin-lake-campfire-maple", {
    description: "Dinner at the Boathouse",
    amountCents: 8450,
    currency: "CAD",
    date: "2026-12-27",
    payerName: "Sam",
    split: [
      { name: "Sam", amountCents: 2050 },
      { name: "Nadia", amountCents: 6400 }
    ]
  });
  const hash = link.slice(link.indexOf("#"));
  const parsed = parseAiFragment(hash, { members: CABIN_MEMBERS, homeCurrency: "CAD" });

  assert.deepEqual(parsed, {
    description: "Dinner at the Boathouse",
    amountCents: 8450,
    currency: "CAD",
    date: "2026-12-27",
    payerId: "u-sam",
    participantIds: ["u-sam", "u-nadia"],
    splitMode: "exact",
    splits: [
      { userId: "u-sam", amountCents: 2050, weight: null },
      { userId: "u-nadia", amountCents: 6400, weight: null }
    ],
    problems: []
  });
});

test("JPY uses 0 decimals and rejects fractional yen", () => {
  const fragment = buildAiFragment({
    description: "Ramen",
    amountCents: 4800,
    currency: "JPY",
    date: "2026-12-27",
    payerName: "Priya",
    split: [
      { name: "Sam", amountCents: 1800 },
      { name: "Priya", amountCents: 3000 }
    ]
  });
  assert.ok(fragment.includes("total=4800"));
  assert.ok(fragment.includes("split=Sam:1800,Priya:3000"));

  const parsed = parseAiFragment(fragment, { members: CABIN_MEMBERS, homeCurrency: "CAD" });
  assert.equal(parsed?.currency, "JPY");
  assert.equal(parsed?.amountCents, 4800);
  assert.deepEqual(parsed?.splits, [
    { userId: "u-sam", amountCents: 1800, weight: null },
    { userId: "u-priya", amountCents: 3000, weight: null }
  ]);
  assert.deepEqual(parsed?.problems, []);

  // Fractional JPY must be dropped, not silently multiplied by 100.
  const badYen = parseAiFragment("#add=1&currency=JPY&total=4800.50&split=Sam:1800.5", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(badYen?.currency, "JPY");
  assert.equal(badYen?.amountCents, null);
  assert.equal(badYen?.splitMode, "equal");
  assert.equal(badYen?.problems.length, 2);
});

test("names with commas, colons, spaces, accents and plus signs survive split parsing", () => {
  const members: AiMember[] = [
    { id: "m1", name: "Smith, Jr." },
    { id: "m2", name: "Dr: Renée" },
    { id: "m3", name: "Mary Jane" },
    { id: "m4", name: "A+B" }
  ];

  const fragment = buildAiFragment({
    description: "Café & snacks",
    amountCents: 5000,
    currency: "CAD",
    payerName: "Smith, Jr.",
    split: [
      { name: "Smith, Jr.", amountCents: 1500 },
      { name: "Dr: Renée", amountCents: 1250 },
      { name: "Mary Jane", amountCents: 1250 },
      { name: "A+B", amountCents: 1000 }
    ]
  });
  const parsed = parseAiFragment(fragment, { members, homeCurrency: "CAD" });
  assert.equal(parsed?.description, "Café & snacks");
  assert.equal(parsed?.payerId, "m1");
  assert.equal(parsed?.splitMode, "exact");
  assert.deepEqual(parsed?.splits, [
    { userId: "m1", amountCents: 1500, weight: null },
    { userId: "m2", amountCents: 1250, weight: null },
    { userId: "m3", amountCents: 1250, weight: null },
    { userId: "m4", amountCents: 1000, weight: null }
  ]);
  assert.deepEqual(parsed?.problems, []);

  // Decomposed accent (NFD) still matches NFC member name, and form-style "+" spaces match.
  const nfd = encodeURIComponent("Dr: Rene\u0301e");
  const parsedNfd = parseAiFragment(`#add=1&paid=Mary+Jane&for=${nfd},Smith%2C%20Jr.`, {
    members,
    homeCurrency: "CAD"
  });
  assert.equal(parsedNfd?.payerId, "m3");
  assert.deepEqual(parsedNfd?.participantIds, ["m2", "m1"]);
  assert.deepEqual(parsedNfd?.problems, []);
});

test("unknown names are dropped and reported in plain words without altering other shares", () => {
  const parsed = parseAiFragment("#add=1&total=84.50&paid=Bob&split=Sam:20.50,Bob:64.00", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(parsed?.payerId, null);
  assert.equal(parsed?.amountCents, 8450);
  assert.equal(parsed?.splitMode, "exact");
  // Sam's 20.50 stays untouched so Exact mode shows the remaining 64.00.
  assert.deepEqual(parsed?.splits, [{ userId: "u-sam", amountCents: 2050, weight: null }]);
  assert.deepEqual(parsed?.problems, ['Couldn\'t match "Bob" to anyone in this group.']);
});

test("member names match trimmed and case-insensitively", () => {
  const parsed = parseAiFragment("#add=1&total=30&paid=%20sAm%20&split=PRIYA:10,nadia%20:20", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(parsed?.payerId, "u-sam");
  assert.deepEqual(parsed?.splits, [
    { userId: "u-priya", amountCents: 1000, weight: null },
    { userId: "u-nadia", amountCents: 2000, weight: null }
  ]);
  assert.deepEqual(parsed?.problems, []);
});

test("bad percent-encoding never throws and reports dropped fields", () => {
  const parsed = parseAiFragment(
    "#add=1&what=%E0%A4%A&total=%ZZ&currency=%2&date=%GG&paid=%E0%A4&split=%ZZ:10,Sam:%E0%A4",
    { members: CABIN_MEMBERS, homeCurrency: "CAD" }
  );
  assert.ok(parsed !== null);
  assert.equal(parsed.description, null);
  assert.equal(parsed.amountCents, null);
  assert.equal(parsed.currency, "CAD");
  assert.equal(parsed.date, null);
  assert.equal(parsed.payerId, null);
  assert.equal(parsed.splitMode, "equal");
  assert.equal(parsed.problems.length >= 5, true);
});

test("negative, zero, scientific-notation and huge amounts are ignored", () => {
  const huge = parseAiFragment("#add=1&total=99999999999999999999&split=Sam:1000000000.01", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(huge?.amountCents, null);
  assert.equal(huge?.splitMode, "equal");
  assert.equal(huge?.problems.length, 2);

  const negative = parseAiFragment("#add=1&total=-15.00&split=Sam:-5.00,Priya:20.00", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(negative?.amountCents, null);
  assert.deepEqual(negative?.splits, [{ userId: "u-priya", amountCents: 2000, weight: null }]);
  assert.equal(negative?.problems.length, 2);

  const sci = parseAiFragment("#add=1&total=1e20", { members: CABIN_MEMBERS, homeCurrency: "CAD" });
  assert.equal(sci?.amountCents, null);
  assert.equal(sci?.problems.length, 1);

  const zeroTotal = parseAiFragment("#add=1&total=0", { members: CABIN_MEMBERS, homeCurrency: "CAD" });
  assert.equal(zeroTotal?.amountCents, null);
  assert.equal(zeroTotal?.problems.length, 1);
});

test("bad dates, unknown currencies and overlong descriptions are ignored with notes", () => {
  const longDesc = "a".repeat(LIMITS.description + 1);
  const parsed = parseAiFragment(
    `#add=1&what=${longDesc}&currency=XYZ&date=2026-02-31`,
    { members: CABIN_MEMBERS, homeCurrency: "CAD" }
  );
  assert.equal(parsed?.description, null);
  assert.equal(parsed?.currency, "CAD");
  assert.equal(parsed?.date, null);
  assert.equal(parsed?.problems.length, 3);

  const maxDesc = "b".repeat(LIMITS.description);
  const ok = parseAiFragment(`#add=1&what=${maxDesc}&currency=usd&date=2026-02-28`, {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(ok?.description, maxDesc);
  assert.equal(ok?.currency, "USD");
  assert.equal(ok?.date, "2026-02-28");
  assert.deepEqual(ok?.problems, []);
});

test("equal split between some people via `for`", () => {
  const fragment = buildAiFragment({
    description: "Trailhead parking",
    amountCents: 1800,
    currency: "CAD",
    payerName: "Sam",
    forNames: ["Sam", "Priya", "Nadia"]
  });
  const parsed = parseAiFragment(fragment, { members: CABIN_MEMBERS, homeCurrency: "CAD" });
  assert.equal(parsed?.splitMode, "equal");
  assert.equal(parsed?.splits, undefined);
  assert.deepEqual(parsed?.participantIds, ["u-sam", "u-priya", "u-nadia"]);
  assert.deepEqual(parsed?.problems, []);

  // If no one in `for` matches, fall back to everyone and report the unknown name.
  const noneMatched = parseAiFragment("#add=1&for=Ghost", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(noneMatched?.splitMode, "equal");
  assert.deepEqual(
    noneMatched?.participantIds,
    CABIN_MEMBERS.map((m) => m.id)
  );
  assert.deepEqual(noneMatched?.problems, ['Couldn\'t match "Ghost" to anyone in this group.']);
});

test("nothing but add=1 opens an empty equal-between-everyone expense", () => {
  const parsed = parseAiFragment("#add=1", { members: CABIN_MEMBERS, homeCurrency: "CAD" });
  assert.deepEqual(parsed, {
    description: null,
    amountCents: null,
    currency: "CAD",
    date: null,
    payerId: null,
    participantIds: CABIN_MEMBERS.map((m) => m.id),
    splitMode: "equal",
    problems: []
  });

  // Non-add fragments are ignored completely.
  assert.equal(parseAiFragment("", { members: CABIN_MEMBERS, homeCurrency: "CAD" }), null);
  assert.equal(parseAiFragment("#section", { members: CABIN_MEMBERS, homeCurrency: "CAD" }), null);
  assert.equal(parseAiFragment("#add=0&what=Dinner", { members: CABIN_MEMBERS, homeCurrency: "CAD" }), null);
});

test("exact split that doesn't sum to total is left alone for Exact mode to flag", () => {
  const parsed = parseAiFragment("#add=1&total=50.00&split=Sam:20.00,Priya:20.00", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.equal(parsed?.amountCents, 5000);
  assert.equal(parsed?.splitMode, "exact");
  assert.deepEqual(parsed?.splits, [
    { userId: "u-sam", amountCents: 2000, weight: null },
    { userId: "u-priya", amountCents: 2000, weight: null }
  ]);
  assert.deepEqual(parsed?.problems, []);
});

test("duplicate person in split keeps the first amount and reports a problem", () => {
  const parsed = parseAiFragment("#add=1&total=30.00&split=Sam:10.00,Sam:20.00", {
    members: CABIN_MEMBERS,
    homeCurrency: "CAD"
  });
  assert.deepEqual(parsed?.splits, [{ userId: "u-sam", amountCents: 1000, weight: null }]);
  assert.equal(parsed?.problems.length, 1);
});

test("buildAiPrompt includes group details, rules and a parseable example link", () => {
  const prompt = buildAiPrompt({
    groupUrl: "https://potluck.example/g/cabin-lake-campfire-maple",
    homeCurrency: "CAD",
    today: "2026-12-27",
    memberNames: ["Sam", "Priya", "Dr: Renée"]
  });
  assert.ok(prompt.includes("Sam, Priya, Dr: Renée"));
  assert.ok(prompt.includes("CAD"));
  assert.ok(prompt.includes("2026-12-27"));
  assert.ok(prompt.includes("https://potluck.example/g/cabin-lake-campfire-maple#add=1"));
  assert.ok(prompt.toLowerCase().includes("ask"));
  assert.ok(prompt.toLowerCase().includes("tax"));
  assert.ok(prompt.toLowerCase().includes("proportion"));
  assert.ok(prompt.toLowerCase().includes("summary table"));

  // The example link at the end of the prompt must round-trip cleanly.
  const exampleLine = prompt.split("\n").at(-1) ?? "";
  const parsed = parseAiFragment(exampleLine.slice(exampleLine.indexOf("#")), {
    members: [
      { id: "u-sam", name: "Sam" },
      { id: "u-priya", name: "Priya" },
      { id: "u-renee", name: "Dr: Renée" }
    ],
    homeCurrency: "CAD"
  });
  assert.equal(parsed?.description, "Dinner");
  assert.equal(parsed?.amountCents, 8450);
  assert.equal(parsed?.date, "2026-12-27");
  assert.equal(parsed?.payerId, "u-sam");
  assert.deepEqual(parsed?.problems, []);
});

test("buildAiPrompt formats JPY example without decimals", () => {
  const prompt = buildAiPrompt({
    groupUrl: "https://potluck.example/g/cabin-lake-campfire-maple",
    homeCurrency: "JPY",
    today: "2026-12-27",
    memberNames: ["Sam", "Priya"]
  });
  const exampleLine = prompt.split("\n").at(-1) ?? "";
  assert.ok(exampleLine.includes("total=8450"));
  assert.ok(exampleLine.includes("split=Sam:2050,Priya:6400"));
});
