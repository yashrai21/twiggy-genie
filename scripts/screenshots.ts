/**
 * Captures screenshots of the main pages against an in-process server with the
 * dev dataset (needs `npm run build` and Playwright). Used for the README and to
 * review UI changes.
 *
 *   npx tsx scripts/screenshots.ts [outDir]          # default docs/screenshots
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createDb, createServices, importDataset, migrate, readDatasetDir } from "@twiggy/core";
import { buildApp } from "../apps/server/src/app.js";

const out = process.argv[2] ?? join(import.meta.dirname, "..", "docs", "screenshots");
const scale = Number(process.env.SHOT_SCALE ?? 2);
const theme = process.env.SHOT_THEME === "dark" ? "dark" : "light"; // SHOT_THEME=dark captures the dark theme
const suffix = theme === "dark" ? "-dark" : "";
mkdirSync(out, { recursive: true });

const db = await createDb("pglite://memory");
await migrate(db);
const root = join(import.meta.dirname, "..");
const { restaurants, dishes } = readDatasetDir(join(root, "data", "dev"));
await importDataset(db, restaurants, dishes);
process.env.WEATHER ??= "off";
const app = await buildApp({ services: createServices(db), llm: null, webDist: join(root, "apps", "web", "dist"), logger: false });
await app.listen({ port: 0, host: "127.0.0.1" });
const url = `http://127.0.0.1:${(app.server.address() as any).port}`;

const PW = "playwright"; // optional dependency, resolved at runtime
let pw: any;
try { pw = await import(PW); } catch { pw = createRequire(import.meta.url)(PW); }
const { chromium } = pw;
const browser = await chromium.launch();
const errors: string[] = [];
const shoot = async (name: string, path: string, opts: { token?: string; width?: number; height?: number; full?: boolean; before?: (p: any) => Promise<void> } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 }, deviceScaleFactor: scale });
  await ctx.addInitScript((t: string) => localStorage.setItem("genie_theme", t), theme);
  if (opts.token) await ctx.addInitScript((t: string) => localStorage.setItem("twiggy_token", t), opts.token);
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => errors.push(`${name}: ${e}`));
  await page.goto(url + path);
  await page.waitForLoadState("load");
  await page.waitForTimeout(1200); // the app holds an SSE stream open, so "networkidle" never fires
  if (opts.before) await opts.before(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${name}${suffix}.png`), fullPage: !!opts.full });
  await ctx.close();
  console.log(`  ${name}${suffix}.png`);
};

const signup = await fetch(`${url}/api/auth/signup`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "asha@example.com", password: "password-123", name: "Asha Rao", city: "Bengaluru", address: "12th Main, Indiranagar", diet: "veg", allergens: ["peanut"], default_budget: 600 }),
});
const token = ((await signup.json()) as any).token as string;

console.log(`Screenshots -> ${out}`);
await shoot("landing", "/");
await shoot("landing-full", "/", { full: true, before: async (p) => p.waitForTimeout(3000) });
await shoot("status", "/status");
await shoot("explore", "/app/explore", { token });
const firstOpen = ((await (await fetch(`${url}/api/restaurants?limit=20`, { headers: { authorization: `Bearer ${token}` } })).json()) as any);
const rid = (firstOpen.restaurants ?? []).find((r: any) => r.accepting_orders)?.restaurant_id ?? "R002";
await shoot("restaurant", `/app/restaurants/${rid}`, { token });
await shoot("chat", "/app/chat", {
  token,
  before: async (p) => {
    const send = async (t: string) => {
      await p.fill('textarea[aria-label="Message Genie"]', t);
      await p.click('button[aria-label="Send"]');
      await p.waitForSelector('textarea[aria-label="Message Genie"]:not([disabled])');
    };
    await send("masala dosa and a filter coffee");
    await send("checkout");
  },
});
await shoot("playground", "/app/playground", {
  token,
  before: async (p) => { await p.getByRole("button", { name: "Forge a confirmation id" }).click(); await p.waitForSelector('[data-testid="mcp-result"]'); },
});
await shoot("chat-empty", "/app/chat", { token });
await shoot("mobile-chat", "/app/chat", { token, width: 390, height: 844 });

await browser.close();
await app.close();
await db.close();
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
