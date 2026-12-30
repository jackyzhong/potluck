// A group's link: four words, such as /g/otter-lantern-maple-brave. The words
// are made by the database (new_ledger_slug); the id behind them never changes.
//
// Kept free of Next.js and Supabase imports so `npm test` can exercise it.

export function groupPath(slug: string): string {
  return `/g/${slug}`;
}

/** Longer than any four words can be, with room for separators typed by hand. */
const MAX_LENGTH = 100;

/**
 * The letters of a link, which is what it is looked up by, or null when it
 * can't be one. People retype these, so case, spaces and hyphens don't matter.
 * `segment` is the last part of the path, still URL-encoded.
 */
export function linkLetters(segment: string): string | null {
  let text = segment;
  try {
    text = decodeURIComponent(segment);
  } catch {
    // Not valid encoding; the checks below decide.
  }
  if (text.length > MAX_LENGTH || !/^[a-z\s\-_+.,]+$/i.test(text)) return null;
  const letters = text.toLowerCase().replace(/[^a-z]/g, "");
  return letters.length >= 12 && letters.length <= 32 ? letters : null;
}

/**
 * Where to go for whatever someone typed or pasted into "Open a group": the
 * words however they are written, or a whole link, old or new. Null when it
 * can't be either.
 */
export function pathFromTyped(text: string): string | null {
  const typed = text.trim();
  const old = /\/ledger\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i.exec(typed);
  if (old) return `/ledger/${old[1].toLowerCase()}`;
  const link = /\/g\/([^/?#\s]+)/.exec(typed);
  const words = link ? link[1] : typed;
  if (!linkLetters(words)) return null;
  // Tidied up so that a link typed by hand usually matches the real one exactly.
  let plain = words;
  try {
    plain = decodeURIComponent(words);
  } catch {
    // linkLetters has already accepted it as it is.
  }
  return groupPath(plain.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, ""));
}

/** The query string to carry along when forwarding to another path. */
export function carryQuery(params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of Array.isArray(value) ? value : [value]) if (v !== undefined) query.append(key, v);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}
