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
import { evalToken, mcpConnect } from "../helpers.js";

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
    // Developer mode (on by default) shows the MCP tool calls; off, customers see plain-language steps.
    await expect.poll(() => page.getByTestId("tool-trace").getByText("search_restaurants").count()).toBeGreaterThan(0);
    await page.getByTestId("dev-mode").click();
    await expect.poll(() => page.getByTestId("plain-steps").getByText(/Searched for “paneer”/).count()).toBeGreaterThan(0);
    expect(await page.getByText("search_restaurants").count()).toBe(0);
    expect(await page.getByRole("link", { name: "MCP playground" }).count()).toBe(0); // builder links hidden too
    await page.reload();
    await page.waitForSelector('textarea[aria-label="Message Genie"]:not([disabled])');
    expect(await page.getByTestId("dev-mode").getAttribute("aria-pressed")).toBe("false"); // the choice persists
    await page.getByTestId("dev-mode").click();
    await send("add the first one");
    await expect.poll(() => page.getByText("Your cart").count()).toBeGreaterThan(0);
    // Order review: the delivery address can be changed for this order.
    await page.getByRole("button", { name: /Review order/ }).first().click();
    await expect.poll(async () => (await page.getByTestId("deliver-to").textContent()) ?? "").toContain("12 MG Road");
    await page.getByTestId("deliver-to").getByRole("button", { name: "Change" }).click();
    await page.fill("#deliver-to", "Forum Mall, Koramangala");
    await page.getByRole("button", { name: "Use this address" }).click();
    await expect.poll(async () => (await page.getByTestId("deliver-to").textContent()) ?? "").toContain("Forum Mall, Koramangala");
    await page.getByRole("button", { name: "Close" }).click();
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

  it("switches between light and dark themes, keeps the choice across reloads, and loads no CSP-blocked script", async () => {
    const ctx = await browser.newContext({ colorScheme: "light" });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    page.on("console", (m: any) => { if (m.type() === "error" && /Content Security Policy/i.test(m.text())) errors.push(m.text()); });
    await page.goto(`${url}/login`);
    const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
    expect(await isDark()).toBe(false);
    await page.getByTestId("theme-dark").click();
    expect(await isDark()).toBe(true);
    // The switch cross-fades for a quarter second, then the dark canvas token applies.
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(15, 12, 11)");
    await page.reload();
    expect(await isDark()).toBe(true); // applied by theme-init.js before React mounts
    await page.getByTestId("theme-light").click();
    expect(await isDark()).toBe(false);
    await page.getByTestId("theme-system").click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(isDark).toBe(true);
    expect(errors).toEqual([]);
    await ctx.close();
  });

  it("landing 'Try it' signs in as a persona and sends the scenario to Genie", async () => {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.goto(url);
    await page.locator('#try').getByRole("button", { name: "Try it" }).nth(1).click(); // the combo scenario
    await page.waitForURL("**/app/chat");
    await expect.poll(() => page.getByText(/Found one restaurant with everything/).count(), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.goto(`${url}/app/playground`);
    await page.getByRole("button", { name: "Forge a confirmation id" }).click();
    await expect.poll(async () => (await page.getByTestId("mcp-result").textContent()) ?? "").toContain("CONFIRMATION_INVALID");
    expect(errors).toEqual([]);
  }, 60_000);

  it("group order: a friend adds their own dish, the host moves it to the cart and orders", async () => {
    const host = await evalToken(url, { diet: "veg", allergens: [], city: "Bengaluru", budget: 3000 });
    const friend = await evalToken(url, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
    const mcp = await mcpConnect(url, friend);
    let rid = "", chicken: any, veg: any;
    for (const r of (await mcp.call("search_restaurants", { query: "chicken", limit: 20 })).data.restaurants.filter((r: any) => r.accepting_orders)) {
      const menu = (await mcp.call("get_menu", { restaurant_id: r.restaurant_id, only_safe: false })).data.dishes;
      chicken = menu.find((d: any) => d.diet_type === "nonveg" && d.is_available);
      veg = menu.find((d: any) => d.diet_type === "veg" && d.is_available);
      if (chicken && veg) { rid = r.restaurant_id; break; }
    }
    await mcp.close();
    const errors: string[] = [];
    const open = async (token: string) => {
      const ctx = await browser.newContext();
      await ctx.addInitScript((t: string) => localStorage.setItem("twiggy_token", t), token);
      const page = await ctx.newPage();
      page.on("pageerror", (e: Error) => errors.push(String(e)));
      page.on("dialog", (d: any) => d.accept());
      return page;
    };
    const hp = await open(host);
    await hp.goto(`${url}/app/restaurants/${rid}`);
    await hp.getByRole("button", { name: "Start a group order" }).click();
    await hp.waitForURL("**/app/groups/**");
    const code = (await hp.getByTestId("group-code").textContent())!.trim();
    expect(code).toMatch(/^[A-Z0-9]{8}$/);

    const fp = await open(friend);
    await fp.goto(`${url}/app/groups/${code}`);
    await fp.getByRole("button", { name: `Add ${chicken.name} to the group` }).click();
    await expect.poll(() => fp.getByRole("button", { name: `More ${chicken.name}` }).count()).toBe(1);
    // The veg host is not even offered the chicken: the menu is filtered by the viewer's own profile.
    await hp.getByRole("button", { name: `Add ${veg.name} to the group` }).click();
    expect(await hp.getByRole("button", { name: `Add ${chicken.name} to the group` }).count()).toBe(0);
    await expect.poll(() => hp.getByText(`1× ${chicken.name}`).count(), { timeout: 10_000 }).toBeGreaterThan(0);
    await hp.screenshot({ path: process.env.UI_SHOTS ? `${process.env.UI_SHOTS}/group-host.png` : undefined, fullPage: true });

    await hp.getByRole("button", { name: /Move to my cart/ }).click();
    await expect.poll(() => hp.getByText(/for Eval/).count()).toBeGreaterThan(0);
    await hp.getByRole("button", { name: "Review order" }).click();
    await hp.getByRole("button", { name: /Place order/ }).click();
    await expect.poll(() => fp.getByText("Ordered").count(), { timeout: 10_000 }).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  }, 60_000);
});
