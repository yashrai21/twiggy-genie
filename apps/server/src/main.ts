import { createDb, createServices, datasetDir, importDataset, migrate, readDatasetDir } from "@twiggy/core";
import { DEMO_USERS } from "./demo.js";
import { buildApp } from "./app.js";

const db = await createDb();
const applied = await migrate(db);
if (applied.length) console.log(`migrations applied: ${applied.join(", ")}`);

// First boot on an empty database: import the dataset so the deployment works out of the box.
const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM restaurants`);
if (n === 0) {
  const found = datasetDir(process.cwd()) ?? datasetDir(new URL("../../..", import.meta.url).pathname);
  if (found) {
    const { restaurants, dishes } = readDatasetDir(found.dir);
    const r = await importDataset(db, restaurants, dishes);
    console.log(`imported ${found.official ? "official" : "SYNTHETIC dev"} dataset: ${r.restaurants} restaurants, ${r.dishes} dishes`);
  }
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

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
