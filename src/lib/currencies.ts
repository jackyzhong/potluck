// The currencies Potluck knows, and how many decimal places each one has.
//
// `decimals` decides what a stored integer means: 1050 is $10.50 but ¥1,050.
// It must come from this table and never from Intl, because Intl's answer
// depends on the ICU version it was built with (rupiah, forint and Colombian
// pesos are 0 in some and 2 in others), so a server and a browser could read
// the same row 100 times apart. For the same reason, never change `decimals`
// for a currency people have already used.
//
// Every code here is one the exchange-rate source covers; see
// src/lib/server/rates.ts.

export type Currency = {
  code: string;
  name: string;
  decimals: number;
};

// In the order the picker lists them: the common ones first, then by name.
const TABLE: readonly (readonly [code: string, name: string, decimals: number])[] = [
  ["CAD", "Canadian dollar", 2],
  ["USD", "US dollar", 2],
  ["EUR", "Euro", 2],
  ["GBP", "British pound", 2],
  ["JPY", "Japanese yen", 0],
  ["AUD", "Australian dollar", 2],
  ["MXN", "Mexican peso", 2],
  ["ARS", "Argentine peso", 2],
  ["BRL", "Brazilian real", 2],
  ["KHR", "Cambodian riel", 0],
  ["CLP", "Chilean peso", 0],
  ["CNY", "Chinese yuan", 2],
  ["COP", "Colombian peso", 0],
  ["CRC", "Costa Rican colón", 2],
  ["CZK", "Czech koruna", 2],
  ["DKK", "Danish krone", 2],
  ["DOP", "Dominican peso", 2],
  ["EGP", "Egyptian pound", 2],
  ["GEL", "Georgian lari", 2],
  ["GTQ", "Guatemalan quetzal", 2],
  ["HKD", "Hong Kong dollar", 2],
  ["HUF", "Hungarian forint", 0],
  ["ISK", "Icelandic króna", 0],
  ["INR", "Indian rupee", 2],
  ["IDR", "Indonesian rupiah", 0],
  ["ILS", "Israeli shekel", 2],
  ["JMD", "Jamaican dollar", 2],
  ["KES", "Kenyan shilling", 2],
  ["LAK", "Lao kip", 0],
  ["MYR", "Malaysian ringgit", 2],
  ["MAD", "Moroccan dirham", 2],
  ["NPR", "Nepalese rupee", 2],
  ["TWD", "New Taiwan dollar", 2],
  ["NZD", "New Zealand dollar", 2],
  ["NOK", "Norwegian krone", 2],
  ["PEN", "Peruvian sol", 2],
  ["PHP", "Philippine peso", 2],
  ["PLN", "Polish złoty", 2],
  ["QAR", "Qatari riyal", 2],
  ["RON", "Romanian leu", 2],
  ["SAR", "Saudi riyal", 2],
  ["SGD", "Singapore dollar", 2],
  ["ZAR", "South African rand", 2],
  ["KRW", "South Korean won", 0],
  ["LKR", "Sri Lankan rupee", 2],
  ["SEK", "Swedish krona", 2],
  ["CHF", "Swiss franc", 2],
  ["THB", "Thai baht", 2],
  ["TRY", "Turkish lira", 2],
  ["AED", "UAE dirham", 2],
  ["VND", "Vietnamese dong", 0]
];

export const CURRENCY_LIST: readonly Currency[] = TABLE.map(([code, name, decimals]) => ({ code, name, decimals }));

export const CURRENCIES: Record<string, Currency> = Object.fromEntries(CURRENCY_LIST.map((c) => [c.code, c]));

/** Digits after the point: 2 for CAD, 0 for JPY. An unknown code counts as 2. */
export function currencyDecimals(code: string): number {
  return Object.hasOwn(CURRENCIES, code) ? CURRENCIES[code].decimals : 2;
}

/**
 * The picker's list: the home currency, then the ones this group has already
 * used, then everything else. `query` matches a code or part of a name.
 */
export function pickerCurrencies(first: readonly string[], query = ""): Currency[] {
  const lead = [...new Set(first)].filter((code) => Object.hasOwn(CURRENCIES, code)).map((code) => CURRENCIES[code]);
  const all = [...lead, ...CURRENCY_LIST.filter((c) => !lead.includes(c))];
  const q = query.trim().toLowerCase();
  return q === "" ? all : all.filter((c) => c.code.toLowerCase().startsWith(q) || c.name.toLowerCase().includes(q));
}
