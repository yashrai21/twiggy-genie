import type { Db } from "./db.js";

/**
 * Ordered, append-only schema migrations. Each runs once and is recorded in
 * schema_migrations. Never edit a shipped migration: add a new one.
 */
export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: "001_init",
    sql: `
CREATE TABLE users (
  id              UUID PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  password_hash   TEXT,
  name            TEXT NOT NULL,
  phone           TEXT,
  address         TEXT NOT NULL DEFAULT '',
  city            TEXT NOT NULL,
  lat             DOUBLE PRECISION,
  lng             DOUBLE PRECISION,
  diet            TEXT NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens       TEXT[] NOT NULL DEFAULT '{}',
  default_budget  INTEGER NOT NULL DEFAULT 500 CHECK (default_budget > 0),
  is_eval         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Opaque bearer tokens. Only a SHA-256 hash is stored, so a DB leak does not leak tokens.
CREATE TABLE api_tokens (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('session','mcp','eval')),
  label         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  last_used_at  TIMESTAMPTZ
);
CREATE INDEX api_tokens_user_idx ON api_tokens(user_id);

CREATE TABLE restaurants (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  cuisines      TEXT[] NOT NULL DEFAULT '{}',
  city          TEXT NOT NULL,
  area          TEXT,
  lat           DOUBLE PRECISION,
  lng           DOUBLE PRECISION,
  rating        NUMERIC(2,1),
  is_open       BOOLEAN NOT NULL DEFAULT TRUE,
  opening_hours TEXT,
  avg_prep_minutes INTEGER,
  image_url     TEXT,
  raw           JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX restaurants_city_idx ON restaurants(lower(city));

CREATE TABLE dishes (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  cuisine       TEXT,
  category      TEXT,
  diet_type     TEXT NOT NULL CHECK (diet_type IN ('veg','egg','nonveg')),
  jain_friendly BOOLEAN NOT NULL DEFAULT FALSE,
  spice_level   INTEGER NOT NULL DEFAULT 1 CHECK (spice_level BETWEEN 0 AND 3),
  allergens     TEXT[] NOT NULL DEFAULT '{}',
  price         INTEGER NOT NULL CHECK (price >= 0),
  prep_minutes  INTEGER NOT NULL CHECK (prep_minutes >= 0),
  rating        NUMERIC(2,1),
  is_available  BOOLEAN NOT NULL DEFAULT TRUE,
  image_url     TEXT,
  raw           JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX dishes_restaurant_idx ON dishes(restaurant_id);
CREATE INDEX dishes_price_idx ON dishes(price);

-- One active cart per user. version bumps on every change; confirmations pin a version.
CREATE TABLE carts (
  user_id       UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id),
  version       INTEGER NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE cart_items (
  user_id   UUID NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id   TEXT NOT NULL REFERENCES dishes(id),
  quantity  INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE confirmations (
  id            TEXT PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_version  INTEGER NOT NULL,
  cart_hash     TEXT NOT NULL,
  total         INTEGER NOT NULL,
  requires_amount_ack BOOLEAN NOT NULL DEFAULT FALSE,
  preview       JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  superseded_at TIMESTAMPTZ
);
CREATE INDEX confirmations_user_idx ON confirmations(user_id);

CREATE TABLE orders (
  id              TEXT PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id   TEXT NOT NULL REFERENCES restaurants(id),
  confirmation_id TEXT NOT NULL UNIQUE REFERENCES confirmations(id),
  status          TEXT NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  items           JSONB NOT NULL,
  subtotal        INTEGER NOT NULL,
  delivery_fee    INTEGER NOT NULL,
  platform_fee    INTEGER NOT NULL,
  taxes           INTEGER NOT NULL,
  total           INTEGER NOT NULL,
  distance_km     NUMERIC(6,2) NOT NULL,
  prep_minutes    INTEGER NOT NULL,
  travel_minutes  INTEGER NOT NULL,
  eta_minutes     INTEGER NOT NULL,
  delivery_address TEXT NOT NULL,
  cancel_reason   TEXT,
  placed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_idx ON orders(user_id, placed_at DESC);
CREATE INDEX orders_active_idx ON orders(status) WHERE status NOT IN ('DELIVERED','CANCELLED');

CREATE TABLE order_events (
  id        BIGSERIAL PRIMARY KEY,
  order_id  TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status    TEXT NOT NULL,
  note      TEXT,
  at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order_idx ON order_events(order_id);

CREATE TABLE conversations (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT 'New chat',
  state       JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations(user_id, updated_at DESC);
CREATE TABLE messages (
  id               BIGSERIAL PRIMARY KEY,
  conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (role IN ('user','assistant','tool')),
  content          JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages(conversation_id, id);
`,
  },
  {
    id: "002_ratings_groups",
    sql: `
CREATE TABLE order_ratings (
  order_id    TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stars       INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Group orders: friends add dishes, each checked against their own profile; the host checks out.
CREATE TABLE group_orders (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  host_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_cart','ordered','cancelled')),
  order_id      TEXT REFERENCES orders(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX group_orders_host_idx ON group_orders(host_user_id, created_at DESC);
CREATE TABLE group_order_items (
  group_id  TEXT NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id   TEXT NOT NULL REFERENCES dishes(id),
  quantity  INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id, dish_id)
);

-- Who a cart line is for. NULL means the cart owner; a group checkout sets the members.
-- The order path checks each line against these people's profiles.
ALTER TABLE cart_items ADD COLUMN for_user_ids UUID[];
`,
  },
  {
    id: "003_app_meta",
    sql: `
-- Small key/value facts about this deployment, e.g. which dataset the catalog was loaded from.
CREATE TABLE app_meta (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
];

export async function migrate(db: Db): Promise<string[]> {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await db.query<{ id: string }>(`SELECT id FROM schema_migrations`)).map((r) => r.id));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.tx(async (q) => {
      for (const stmt of splitSql(m.sql)) await q.query(stmt);
      await q.query(`INSERT INTO schema_migrations (id) VALUES ($1)`, [m.id]);
    });
    applied.push(m.id);
  }
  return applied;
}

function splitSql(sql: string): string[] {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
}
