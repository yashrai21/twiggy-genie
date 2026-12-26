import { createDb, createServices, datasetDir, migrate, syncCatalog } from "@twiggy/core";
import { DEMO_USERS } from "./demo.js";
import { buildApp } from "./app.js";

const db = await createDb();
const applied = await migrate(db);
if (applied.length) console.log(`migrations applied: ${applied.join(", ")}`);

// Load the dataset (data/official if present, else the synthetic data/dev). An empty database gets it
// imported; a catalog loaded from different files is replaced once (CATALOG_AUTO_REPLACE=0 keeps it).
const found = datasetDir(process.cwd()) ?? datasetDir(new URL("../../..", import.meta.url).pathname);
if (found) {
  const r = await syncCatalog(db, found);
  const label = found.official ? "official" : "SYNTHETIC dev";
  if (r.action === "unchanged") console.log(`catalog: ${label} dataset already loaded (${r.fingerprint})`);
  else if (r.action === "kept_existing") console.log(`catalog: dataset files changed but CATALOG_AUTO_REPLACE=0, keeping the loaded catalog (${r.fingerprint})`);
  else console.log(`catalog: ${r.action} ${label} dataset: ${r.report!.restaurants} restaurants, ${r.report!.dishes} dishes, ${r.report!.closed_restaurants} closed, ${r.report!.injection_flagged_descriptions} injection-flagged, ${r.report!.errors.length} rejected rows`);
}

const services = createServices(db);

// Public demo logins (listed in the README). Profiles are reset on every boot.
// Set SEED_DEMO_USERS=0 to skip.
if (process.env.SEED_DEMO_USERS !== "0") {
  const password = process.env.DEMO_PASSWORD ?? "genie-demo-pass";
  for (const d of DEMO_USERS) {
    const [row] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email=$1`, [d.email]);
    if (!row) await services.auth.signup({ email: d.email, name: d.name, city: d.city, address: d.address, diet: d.diet, allergens: [...d.allergens], default_budget: d.default_budget, password });
    else await services.auth.updateProfile(row.id, { name: d.name, city: d.city, address: d.address, diet: d.diet, allergens: [...d.allergens], default_budget: d.default_budget });
  }
}
services.orders.startSimulator();
const app = await buildApp({ services, logger: process.env.NODE_ENV === "production" });
const port = Number(process.env.PORT ?? 8787);
await app.listen({ port, host: "0.0.0.0" });
console.log(`Twiggy running on http://localhost:${port}  (MCP: /mcp)`);

// Render's free plan sleeps after 15 idle minutes, and the next request then waits about a minute.
// A request to our own public URL every 10 minutes keeps it awake (RENDER_EXTERNAL_URL is set by
// Render; KEEP_AWAKE=off disables it, and it does nothing elsewhere).
const publicUrl = process.env.KEEP_AWAKE_URL || process.env.RENDER_EXTERNAL_URL;
if (publicUrl && process.env.KEEP_AWAKE !== "off") {
  setInterval(() => { fetch(`${publicUrl.replace(/\/$/, "")}/api/health`).catch(() => {}); }, 10 * 60_000).unref();
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
