// node capture.mjs <outDir> [light|dark]
import { createRequire } from "node:module";
import path from "node:path";

// Playwright is not a project dependency; this resolves a globally installed one.
const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = "http://localhost:3555";
const LEDGER = "4d310fa6-5e2a-588a-bf2e-2ecbf9bfea75";
const LINK = "cabin-lake-campfire-maple"; // the mock's `slug`
const SAM = "1b7de7d0-f5aa-5b84-9105-1b7e3a355015";
const out = process.argv[2];
const themes = process.argv[3] ? [process.argv[3]] : ["light", "dark"];
const HIDE_DEV = "nextjs-portal{display:none!important}";

async function ctx(browser, theme, width, height, scale) {
  const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, hasTouch: width < 500 });
  await c.addInitScript(([L, S, T]) => {
    localStorage.setItem("potluck:viewer:" + L, S);
    localStorage.setItem("potluck:theme", T);
  }, [LEDGER, SAM, theme]);
  return c;
}
async function open(c, q = "") {
  const p = await c.newPage();
  await p.goto(`${BASE}/g/${LINK}${q}`, { waitUntil: "networkidle" });
  await p.addStyleTag({ content: HIDE_DEV });
  await p.waitForTimeout(800);
  return p;
}
const shot = (p, name, opts) => p.screenshot({ path: path.join(out, name), animations: "disabled", ...opts });

// Capture one element with everything around it transparent, so rounded
// corners don't pick up the page or the sheet's dimmed backdrop.
const ISOLATE = `html,body{background:transparent!important}
body *{visibility:hidden!important}
[data-shot-target],[data-shot-target] *{visibility:visible!important}
[data-shot-target],[data-shot-target] *{box-shadow:none!important}
::backdrop{background:transparent!important}`;
async function isolatedShot(p, locator, name, clip) {
  await locator.evaluate((el) => el.setAttribute("data-shot-target", ""));
  const style = await p.addStyleTag({ content: ISOLATE });
  await shot(p, name, { clip, omitBackground: true });
  await style.evaluate((el) => el.remove());
  await locator.evaluate((el) => el.removeAttribute("data-shot-target"));
}
async function bottomSheetClip(p, sel, height) {
  const box = await p.locator(sel).first().boundingBox();
  return { x: 0, y: box.y, width: 390, height };
}

(async () => {
  const b = await chromium.launch({ channel: "chrome" }); // the installed Chrome
  for (const theme of themes) {
    // laptop: 1440x900 at 1.5x -> 2160x1350
    let c = await ctx(b, theme, 1440, 900, 1.5);
    let p = await open(c);
    await p.getByText("Dinner at the Boathouse").first().click();
    await p.waitForTimeout(700);
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.mouse.move(700, 895);
    await p.waitForTimeout(300);
    await shot(p, `laptop-${theme}.png`);
    await c.close();

    // phone at 390x844 @2x
    c = await ctx(b, theme, 390, 844, 2);
    p = await open(c);
    await shot(p, `phone-${theme}.png`);
    const hero = p.locator('section[aria-labelledby="hero-label"]').first();
    const hb = await hero.boundingBox();
    await isolatedShot(p, hero, `hero-${theme}.png`, { x: hb.x, y: hb.y, width: 358, height: Math.round(hb.height) });

    // viewer sheet
    await p.getByRole("button", { name: /switch person/ }).first().click();
    await p.waitForTimeout(800);
    const sheet = p.locator('[aria-labelledby="viewer-sheet-title"]').first();
    await isolatedShot(p, sheet, `viewer-${theme}.png`, await bottomSheetClip(p, '[aria-labelledby="viewer-sheet-title"]', 458));
    await p.keyboard.press("Escape");
    await p.waitForTimeout(400);

    // composer sheet
    await p.getByRole("button", { name: "Add expense" }).last().click();
    await p.waitForTimeout(800);
    const dlg = p.getByRole("dialog").last();
    await dlg.getByRole("textbox").first().fill("Late-night poutine");
    await dlg.locator('input[inputmode="decimal"]').first().fill("64.50");
    await dlg.getByRole("tab", { name: "Percent" }).click();
    await p.waitForTimeout(300);
    const pcts = { Your: "40", "Priya's": "30", "Marco's": "20", "Lena's": "10" };
    for (const [who, v] of Object.entries(pcts)) {
      const f = dlg.locator(`input[aria-label="${who} percentage"]`);
      if (await f.count()) await f.fill(v);
    }
    await dlg.evaluate(() => document.activeElement && document.activeElement.blur());
    await p.waitForTimeout(400);
    await isolatedShot(p, dlg, `composer-${theme}.png`, { x: 0, y: (await dlg.boundingBox()).y, width: 390, height: 566 });
    await c.close();

    // settle-up plan, phone balances tab
    c = await ctx(b, theme, 390, 844, 2);
    p = await open(c, "?tab=balances");
    const plan = p.locator('[aria-labelledby="settle-plan-title"]').first();
    await plan.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    const pb = await plan.boundingBox();
    await isolatedShot(p, plan, `plan-${theme}.png`, { x: pb.x, y: pb.y, width: 358, height: 420 });
    await c.close();
  }
  await b.close();
})();
