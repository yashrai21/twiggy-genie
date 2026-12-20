import { createDb, createServices, datasetDir, importDataset, migrate, readDatasetDir } from "@twiggy/core";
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
