/**
 * Boots a real Twiggy server (HTTP + /mcp) on a random port against a fresh
 * database. TEST_DATABASE_URL=postgres://... uses real Postgres (a throwaway
 * schema per test file); otherwise an in-memory PGlite database is used.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createDb, createServices, importDataset, migrate, readDatasetDir, type Db } from "@twiggy/core";
import { buildApp } from "../apps/server/src/app.js";

process.env.SIM_TIME_SCALE ??= "0.1";

async function freshDb(): Promise<{ db: Db; drop: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return { db: await createDb("pglite://memory"), drop: async () => {} };
  const schema = `t_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const admin = await createDb(url);
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.close();
  const sep = url.includes("?") ? "&" : "?";
  const db = await createDb(`${url}${sep}options=-c%20search_path%3D${schema}`);
  return {
    db,
    drop: async () => {
      const a = await createDb(url);
      await a.query(`DROP SCHEMA ${schema} CASCADE`);
      await a.close();
    },
  };
}

export async function startTestApp(opts: { llm?: any; weather?: any; geocoder?: any; dataset?: "dev" | "official" } = {}) {
  const { db, drop } = await freshDb();
  await migrate(db);
  const { restaurants, dishes } = readDatasetDir(join(import.meta.dirname, "..", "data", opts.dataset ?? "dev"));
  await importDataset(db, restaurants, dishes);
  const services = createServices(db, { weather: opts.weather, geocoder: opts.geocoder });
  const app = await buildApp({ services, llm: opts.llm ?? null, webDist: null });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;
  return {
    app, db, services, url,
    async close() {
      await app.close();
      await db.close();
      await drop();
    },
  };
}

export async function evalToken(url: string, profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${url}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  if (res.status !== 200) throw new Error(`eval token failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { token: string }).token;
}

export interface Mcp {
  client: Client;
  call(name: string, args?: Record<string, unknown>): Promise<{ ok: boolean; data: any }>;
  close(): Promise<void>;
}

export async function mcpConnect(url: string, token: string): Promise<Mcp> {
  const client = new Client({ name: "twiggy-tests", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  // Real clients list tools first, which makes the SDK validate every result against its output schema.
  await client.listTools();
  return {
    client,
    async call(name, args = {}) {
      const res: any = await client.callTool({ name, arguments: args });
      const text = res.content?.[0]?.text ?? "{}";
      let data = res.structuredContent;
      if (!data) { try { data = JSON.parse(text); } catch { data = { error: { code: "INVALID_ARGUMENTS", message: text } }; } }
      return { ok: !res.isError, data };
    },
    close: () => client.close(),
  };
}

/** First dish id from a search that satisfies `pred`. */
export async function findDish(mcp: Mcp, args: Record<string, unknown>, pred: (d: any, r: any) => boolean = () => true) {
  const s = await mcp.call("search_restaurants", { limit: 20, ...args });
  for (const r of s.data.restaurants) for (const d of r.matching_dishes) if (pred(d, r)) return { dish: d, restaurant: r };
  throw new Error(`no dish found for ${JSON.stringify(args)}`);
}
