/**
 * Browser smoke test of the Genie web app: sign up, order through Genie with a
 * preview and an explicit yes, see the order page. Needs the built web app
 * (npm run build) and Playwright; skipped when either is missing.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createServices, importDataset, migrate, readDatasetDir } from "@twiggy/core";
import { buildApp } from "../../apps/server/src/app.js";

const dist = join(import.meta.dirname, "../../apps/web/dist");
let playwright: any = null;
const PW = "playwright"; // optional dependency, resolved at runtime
try { playwright = await import(PW); } catch {
  try { playwright = createRequire(import.meta.url)(PW); } catch { /* optional: not installed */ }
}
const ready = !!playwright && existsSync(join(dist, "index.html"));

describe.skipIf(!ready)("Genie web app (browser)", () => {
  let app: any, db: any, url = "", browser: any;
  beforeAll(async () => {
    db = await createDb("pglite://memory");
    await migrate(db);
    const { restaurants, dishes } = readDatasetDir(join(import.meta.dirname, "../../data/dev"));
    await importDataset(db, restaurants, dishes);
    app = await buildApp({ services: createServices(db), llm: null, webDist: dist });
    await app.listen({ port: 0, host: "127.0.0.1" });
    url = `http://127.0.0.1:${app.server.address().port}`;
    browser = await playwright.chromium.launch();
  });
  afterAll(async () => { await browser?.close(); await app?.close(); await db?.close(); });

  it("signs up, orders via Genie after an explicit yes, and shows the order", async () => {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.goto(`${url}/signup`);
    await page.fill("#email", `ui-${Date.now()}@example.com`);
    await page.fill("#pw", "password-123");
    await page.fill("#name", "Test User");
    await page.fill("#address", "12 MG Road");
    await page.locator('label:has-text("Peanut")').first().click();
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL("**/app/chat");

    const box = page.locator('textarea[aria-label="Message Genie"]');
    const send = async (text: string) => {
      await box.fill(text);
      await page.click('button[aria-label="Send"]');
      await page.waitForSelector('textarea[aria-label="Message Genie"]:not([disabled])');
    };
    await send("paneer under 300");
    await send("add the first one");
    await expect.poll(() => page.getByText("Your cart").count()).toBeGreaterThan(0);
    await send("checkout");
    await expect.poll(() => page.getByRole("button", { name: "Yes, place it" }).count()).toBe(1);
    await page.getByRole("button", { name: "Yes, place it" }).click();
    await page.waitForSelector('textarea[aria-label="Message Genie"]:not([disabled])');
    await expect.poll(() => page.getByText("Order placed!").count()).toBeGreaterThan(0);
    await page.getByRole("link", { name: /Track/ }).first().click();
    await page.waitForURL("**/app/orders/**");
    await expect.poll(() => page.getByText("Live status").count()).toBe(1);
    expect(errors).toEqual([]);
  }, 60_000);
});
