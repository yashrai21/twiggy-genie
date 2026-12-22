import type { GeocodeService } from "./geocode.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Db } from "../db/db.js";
import { DomainError } from "../domain/errors.js";
import { CITY_CENTROIDS, cityKey } from "../domain/geo.js";
import { normalizeAllergens, normalizeDiet } from "../domain/policy.js";
import type { UserProfile } from "../domain/types.js";
import { toUser } from "./rows.js";

const SESSION_DAYS = 30;
const EVAL_TOKEN_DAYS = 7;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser", 10);
const newToken = () => `tg_${randomBytes(32).toString("base64url")}`;

const dietSchema = z.string().transform((v, ctx) => {
  const d = normalizeDiet(v);
  if (!d) {
    ctx.addIssue({ code: "custom", message: "diet must be one of veg, jain, eggetarian, nonveg" });
    return z.NEVER;
  }
  return d;
});

export const profileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(300).default(""),
  city: z.string().trim().min(2).max(60),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  diet: dietSchema,
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  default_budget: z.number().int().min(50).max(100000).default(500),
});

export const signupSchema = profileSchema.extend({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
});

/** The exact body of POST /api/eval/token. */
export const evalProfileSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  city: z.string().trim().min(2).max(60),
  budget: z.number().positive().max(1_000_000),
});

export function parseOrThrow<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new DomainError("VALIDATION_ERROR", r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  }
  return r.data;
}

/** Display form of a city ("bangalore" -> "Bengaluru"). */
export function displayCity(city: string): string {
  const k = cityKey(city);
  return k.replace(/\b\w/g, (c) => c.toUpperCase());
}

export class AuthService {
  constructor(private db: Db, private geocoder?: GeocodeService) {}

  /** Pins a real user's address on the map (best effort; the city centre stays if it can't be found). */
  private async pin(address: string, city: string): Promise<{ lat: number; lng: number } | null> {
    const loc = address.trim() && this.geocoder ? await this.geocoder.locate(address, city) : null;
    return loc?.basis === "address" ? { lat: loc.lat, lng: loc.lng } : null;
  }

  private async insertUser(p: {
    email: string; password_hash: string | null; name: string; phone?: string | null; address: string; city: string;
    lat?: number | null; lng?: number | null; diet: string; allergens: string[]; default_budget: number; is_eval?: boolean;
  }): Promise<UserProfile> {
    const centroid = CITY_CENTROIDS[cityKey(p.city)];
    const rows = await this.db.query(
      `INSERT INTO users (id,email,password_hash,name,phone,address,city,lat,lng,diet,allergens,default_budget,is_eval)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [randomUUID(), p.email, p.password_hash, p.name, p.phone ?? null, p.address, displayCity(p.city),
       p.lat ?? centroid?.lat ?? null, p.lng ?? centroid?.lng ?? null, p.diet, normalizeAllergens(p.allergens),
       Math.round(p.default_budget), p.is_eval ?? false],
    );
    return toUser(rows[0]);
  }

  async issueToken(userId: string, kind: "session" | "mcp" | "eval", label?: string, days: number | null = SESSION_DAYS) {
    const token = newToken();
    const expires = days == null ? null : new Date(Date.now() + days * 86_400_000);
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO api_tokens (id,user_id,token_hash,kind,label,expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, userId, hashToken(token), kind, label ?? null, expires],
    );
    return { token, id, expires_at: expires?.toISOString() ?? null };
  }

  async signup(input: unknown) {
    const p = parseOrThrow(signupSchema, input);
    const exists = await this.db.query(`SELECT 1 FROM users WHERE email=$1`, [p.email]);
    if (exists.length) throw new DomainError("EMAIL_TAKEN", "An account with this email already exists");
    const pinned = p.lat == null && p.address ? await this.pin(p.address, p.city) : null;
    const user = await this.insertUser({ ...p, ...(pinned ?? {}), password_hash: await bcrypt.hash(p.password, 10) });
    const t = await this.issueToken(user.id, "session", "web");
    return { user, token: t.token };
  }

  async login(input: unknown) {
    const p = parseOrThrow(z.object({ email: z.string().trim().toLowerCase(), password: z.string() }), input);
    const rows = await this.db.query(`SELECT * FROM users WHERE email=$1 AND is_eval = FALSE`, [p.email]);
    const row = rows[0];
    // Always run bcrypt so response time does not reveal whether the email exists.
    const ok = await bcrypt.compare(p.password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) throw new DomainError("INVALID_CREDENTIALS", "Email or password is incorrect");
    const t = await this.issueToken(row.id, "session", "web");
    return { user: toUser(row), token: t.token };
  }

  /** POST /api/eval/token: a fresh user with exactly this profile, and a bearer token for /mcp. */
  async createEvalUser(input: unknown) {
    const p = parseOrThrow(evalProfileSchema, input);
    const id = randomUUID().slice(0, 8);
    const user = await this.insertUser({
      email: `eval-${id}-${Date.now()}@eval.twiggy.local`,
      password_hash: null,
      name: `Eval user ${id}`,
      address: `Evaluation address, ${displayCity(p.city)}`,
      city: p.city,
      diet: p.diet,
      allergens: p.allergens,
      default_budget: p.budget,
      is_eval: true,
    });
    const t = await this.issueToken(user.id, "eval", "eval", EVAL_TOKEN_DAYS);
    return { token: t.token, user };
  }

  /**
   * "Try it as Asha": a fresh, throwaway user with a demo persona's profile and a
   * one-day session. Each visitor gets their own cart and orders, so judges
   * trying the demo at the same time never see each other's state.
   */
  async createDemoUser(persona: { name: string; city: string; address: string; diet: string; allergens: readonly string[]; default_budget: number }) {
    const id = randomUUID().slice(0, 8);
    const user = await this.insertUser({
      email: `demo-${id}-${Date.now()}@demo.twiggy.local`, password_hash: null, name: persona.name, address: persona.address,
      city: persona.city, diet: persona.diet, allergens: [...persona.allergens], default_budget: persona.default_budget, is_eval: true,
    });
    const t = await this.issueToken(user.id, "session", "demo", 1);
    return { user, token: t.token };
  }

  /** Resolves a bearer token to its user, or throws UNAUTHENTICATED. */
  async authenticate(token: string | undefined | null): Promise<UserProfile & { token_id: string; token_kind: string }> {
    if (!token) throw new DomainError("UNAUTHENTICATED", "Missing bearer token");
    const rows = await this.db.query(
      `SELECT u.*, t.id AS token_id, t.kind AS token_kind FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())`,
      [hashToken(token)],
    );
    if (!rows.length) throw new DomainError("UNAUTHENTICATED", "Invalid or expired token");
    const r = rows[0];
    this.db.query(`UPDATE api_tokens SET last_used_at=now() WHERE id=$1`, [r.token_id]).catch(() => {});
    return { ...toUser(r), token_id: r.token_id, token_kind: r.token_kind };
  }

  async logout(token: string) {
    await this.db.query(`UPDATE api_tokens SET revoked_at=now() WHERE token_hash=$1`, [hashToken(token)]);
  }

  async getUser(userId: string): Promise<UserProfile> {
    const rows = await this.db.query(`SELECT * FROM users WHERE id=$1`, [userId]);
    if (!rows.length) throw new DomainError("NOT_FOUND", "User not found");
    return toUser(rows[0]);
  }

  async updateProfile(userId: string, input: unknown): Promise<UserProfile> {
    const p = parseOrThrow(profileSchema.partial(), input);
    const current = await this.getUser(userId);
    const city = p.city ?? current.city;
    const centroid = CITY_CENTROIDS[cityKey(city)];
    const cityChanged = p.city !== undefined && cityKey(p.city) !== cityKey(current.city);
    const addressChanged = p.address !== undefined && p.address.trim() !== current.address.trim();
    // A new address (or city) moves the delivery point to that address when it can be found on the map.
    const pinned = p.lat === undefined && (addressChanged || cityChanged) && !current.is_eval ? await this.pin(p.address ?? current.address, city) : null;
    if (pinned) { p.lat = pinned.lat; p.lng = pinned.lng; }
    else if (p.lat === undefined && addressChanged && !cityChanged) { p.lat = centroid?.lat ?? null; p.lng = centroid?.lng ?? null; }
    const rows = await this.db.query(
      `UPDATE users SET name=$2, phone=$3, address=$4, city=$5, lat=$6, lng=$7, diet=$8, allergens=$9, default_budget=$10
       WHERE id=$1 RETURNING *`,
      [userId, p.name ?? current.name, p.phone !== undefined ? p.phone : current.phone, p.address ?? current.address,
       displayCity(city),
       p.lat !== undefined ? p.lat : cityChanged ? centroid?.lat ?? null : current.lat,
       p.lng !== undefined ? p.lng : cityChanged ? centroid?.lng ?? null : current.lng,
       p.diet ?? current.diet, p.allergens ? normalizeAllergens(p.allergens) : current.allergens,
       p.default_budget ?? current.default_budget],
    );
    return toUser(rows[0]);
  }

  async listTokens(userId: string) {
    return this.db.query(
      `SELECT id, kind, label, created_at, expires_at, last_used_at FROM api_tokens
       WHERE user_id=$1 AND kind='mcp' AND revoked_at IS NULL ORDER BY created_at DESC`,
      [userId],
    );
  }

  async revokeToken(userId: string, tokenId: string) {
    const rows = await this.db.query(`UPDATE api_tokens SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id`, [tokenId, userId]);
    if (!rows.length) throw new DomainError("NOT_FOUND", "Token not found");
  }
}
