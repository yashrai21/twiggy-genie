/**
 * Minimal database adapter so the same SQL runs on real Postgres (`pg`) in
 * production and on PGlite (Postgres compiled to WASM) for zero-setup local
 * development. Both speak the same dialect and the same `$1` parameters.
 */
import pg from "pg";

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Runs `fn` in a single transaction; rolls back if it throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly kind: "postgres" | "pglite";
}

class PgDb implements Db {
  readonly kind = "postgres" as const;
  constructor(private pool: pg.Pool) {}
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.pool.query(sql, params as any[]);
    return res.rows as T[];
  }
  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const q: Queryable = {
        query: async <R>(sql: string, params: unknown[] = []) => (await client.query(sql, params as any[])).rows as R[],
      };
      const out = await fn(q);
      await client.query("COMMIT");
      return out;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  async close() {
    await this.pool.end();
  }
}

class PgliteDb implements Db {
  readonly kind = "pglite" as const;
  // PGlite is single-connection; serialise transactions so they never interleave.
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private db: any) {}
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    await this.chain;
    const res = await this.db.query(sql, params);
    return res.rows as T[];
  }
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const run = this.chain.then(() =>
      this.db.transaction(async (t: any) =>
        fn({ query: async <R>(sql: string, params: unknown[] = []) => (await t.query(sql, params)).rows as R[] }),
      ),
    );
    this.chain = run.catch(() => {});
    return run as Promise<T>;
  }
  async close() {
    await this.db.close();
  }
}

// Return NUMERIC and BIGINT as JS numbers (all our amounts are small).
pg.types.setTypeParser(1700, (v) => parseFloat(v));
pg.types.setTypeParser(20, (v) => parseInt(v, 10));

/**
 * DATABASE_URL=postgres://...  -> real Postgres
 * DATABASE_URL=pglite://./.pglite (or unset) -> embedded PGlite (dev fallback)
 * DATABASE_URL=pglite://memory -> in-memory PGlite (tests)
 */
export async function createDb(url = process.env.DATABASE_URL): Promise<Db> {
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    // Hosted Postgres (Neon, Supabase, Render...) needs TLS; certificates are verified unless
    // PGSSL_NO_VERIFY=1 is set explicitly for a provider with a private CA.
    const needsTls = /sslmode=(require|verify)|neon\.tech|supabase\.co|render\.com/.test(url);
    const ssl = needsTls ? { rejectUnauthorized: process.env.PGSSL_NO_VERIFY !== "1" } : undefined;
    const pool = new pg.Pool({ connectionString: url, ssl, max: Number(process.env.DB_POOL_SIZE ?? 10) });
    return new PgDb(pool);
  }
  if (url && !/^pglite:\/\//.test(url)) {
    // Never echo the value: it may contain a password.
    throw new Error("DATABASE_URL is set but is not a postgres:// / postgresql:// or pglite:// URL. Paste the plain connection string (no psql prefix, quotes or spaces), or unset it to use embedded PGlite.");
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const target = url?.replace(/^pglite:\/\//, "") || "./.pglite";
  const db = target === "memory" ? new PGlite() : new PGlite(target);
  await db.waitReady;
  return new PgliteDb(db);
}
