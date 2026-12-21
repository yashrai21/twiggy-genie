/**
 * Maps the challenge dataset (JSON or CSV, snake_case or camelCase) onto our
 * schema. It never guesses a dietary or allergen classification: a dish whose
 * veg/non-veg status cannot be read is rejected and reported, not imported.
 */
import type { Dish, DishDiet, Restaurant } from "../domain/types.js";

type Raw = Record<string, any>;

function pick(o: Raw, ...keys: string[]): any {
  for (const k of keys) {
    if (k.includes(".")) {
      const v = k.split(".").reduce<any>((acc, p) => (acc == null ? undefined : acc[p]), o);
      if (v !== undefined && v !== null && v !== "") return v;
      continue;
    }
    for (const cand of [k, camel(k), k.toLowerCase(), k.toUpperCase()]) {
      if (o[cand] !== undefined && o[cand] !== null && o[cand] !== "") return o[cand];
    }
  }
  return undefined;
}
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

export function toBool(v: any): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const s = String(v).trim().toLowerCase();
  if (["true", "yes", "y", "1", "open", "available"].includes(s)) return true;
  if (["false", "no", "n", "0", "closed", "unavailable"].includes(s)) return false;
  return undefined;
}

function toNum(v: any): number | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[₹,\s]|rs\.?|inr|mins?|minutes?/gi, ""));
  return Number.isFinite(n) ? n : undefined;
}

export function toList(v: any): string[] {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  const s = String(v).trim();
  if (!s || /^(none|nil|na|n\/a|-|\[\])$/i.test(s)) return [];
  if (s.startsWith("[")) {
    try { return toList(JSON.parse(s)); } catch { /* fall through */ }
  }
  return s.split(/[|;,]/).map((x) => x.trim()).filter((x) => x && !/^(none|nil|na)$/i.test(x));
}

export function toDishDiet(o: Raw): DishDiet | undefined {
  const egg = toBool(pick(o, "contains_egg", "is_egg", "egg"));
  const label = pick(o, "diet", "diet_type", "veg_type", "veg_nonveg", "veg_or_nonveg", "food_type", "type", "category_type", "classification");
  if (typeof label === "string") {
    const s = label.toLowerCase().replace(/[^a-z]/g, "");
    if (["veg", "vegetarian", "pureveg", "v", "vegan"].includes(s)) return egg ? "egg" : "veg";
    if (["egg", "eggetarian", "containsegg", "eggitarian"].includes(s)) return "egg";
    if (["nonveg", "nonvegetarian", "nv", "meat"].includes(s)) return "nonveg";
  }
  const veg = toBool(pick(o, "is_veg", "veg", "vegetarian", "is_vegetarian"));
  if (veg === true) return egg ? "egg" : "veg";
  if (veg === false) return egg ? "egg" : "nonveg";
  const nonveg = toBool(pick(o, "is_non_veg", "is_nonveg", "non_veg", "nonveg"));
  if (nonveg !== undefined) return nonveg ? "nonveg" : egg ? "egg" : "veg";
  return undefined;
}

/** Spice to 0..3. Accepts words or numbers on a 0-3, 1-5 or 0-10 scale (scale = dataset max). */
export function toSpice(v: any, scaleMax = 3): number {
  if (v === undefined) return 1;
  if (typeof v === "string" && isNaN(Number(v))) {
    const s = v.toLowerCase();
    if (/(extra|very|super)\s*(hot|spicy)|fiery/.test(s)) return 3;
    if (/hot|spicy|high/.test(s)) return 3;
    if (/medium|moderate/.test(s)) return 2;
    if (/mild|low/.test(s)) return 1;
    if (/none|no|not/.test(s)) return 0;
    return 1;
  }
  const n = Number(v);
  if (scaleMax <= 3) return Math.max(0, Math.min(3, Math.round(n)));
  return Math.max(0, Math.min(3, Math.round((n / scaleMax) * 3)));
}

/**
 * Menu section for display only, when the dataset has none (the official one does not).
 * Never used for diet or allergen decisions.
 */
export function menuSection(name: string): string {
  const n = name.toLowerCase();
  if (/jamun|rasmalai|brownie|custard|chikki|kheer|halwa|ice cream|kulfi|dessert|cake/.test(n)) return "Desserts";
  if (/biryani|pulao|fried rice|jeera rice|lemon rice|khichdi|noodles|thali/.test(n)) return "Rice & noodles";
  if (/dosa|idli|vada|upma|paratha|poha/.test(n) && !/vada pav/.test(n)) return "Breakfast & tiffin";
  if (/puri|chaat|bhel|dabeli|pav|roll|manchurian/.test(n)) return "Street food & snacks";
  if (/salad|bowl|quinoa|sprouts/.test(n)) return "Salads & bowls";
  return "Mains";
}

export interface NormalizedDataset {
  restaurants: (Restaurant & { raw: Raw })[];
  dishes: (Dish & { raw: Raw })[];
  errors: string[];
  warnings: string[];
}

export function normalizeDataset(rawRestaurants: Raw[], rawDishes: Raw[]): NormalizedDataset {
  const errors: string[] = [];
  const warnings: string[] = [];
  const restaurants: NormalizedDataset["restaurants"] = [];
  const dishes: NormalizedDataset["dishes"] = [];
  const seenR = new Set<string>();
  const seenD = new Set<string>();

  // Dishes may be nested inside restaurants.
  const nested: Raw[] = [];
  for (const r of rawRestaurants) {
    const rid = String(pick(r, "id", "restaurant_id", "rid") ?? "");
    for (const d of pick(r, "dishes", "menu", "items", "menu_items") ?? []) nested.push({ restaurant_id: rid, ...d });
  }
  const allDishes = [...rawDishes, ...nested];
  const spiceValues = allDishes.map((d) => pick(d, "spice_level", "spice", "spiciness", "spicy_level")).filter((v) => v !== undefined && !isNaN(Number(v))).map(Number);
  const spiceMax = spiceValues.length ? Math.max(3, ...spiceValues) : 3;

  for (const r of rawRestaurants) {
    const id = pick(r, "id", "restaurant_id", "rid");
    const name = pick(r, "name", "restaurant_name", "title");
    const loc = pick(r, "location");
    const city = pick(r, "city", "location.city") ?? (typeof loc === "string" ? loc.split(",").pop()?.trim() : undefined);
    if (id === undefined || !name || !city) { errors.push(`restaurant skipped (missing id/name/city): ${JSON.stringify(r).slice(0, 120)}`); continue; }
    if (seenR.has(String(id))) { errors.push(`duplicate restaurant id ${id} skipped`); continue; }
    seenR.add(String(id));
    const closedFlag = toBool(pick(r, "is_closed", "closed", "temporarily_closed"));
    const openFlag = toBool(pick(r, "is_open", "open", "accepting_orders", "status", "is_active", "active"));
    const isOpen = closedFlag === true ? false : openFlag ?? true;
    restaurants.push({
      id: String(id),
      name: String(name),
      description: String(pick(r, "description", "about", "desc", "tagline") ?? ""),
      cuisines: toList(pick(r, "cuisines", "cuisine", "cuisine_type")),
      city: String(city),
      area: pick(r, "area", "locality", "neighbourhood", "neighborhood", "location.area", "address") ?? (typeof loc === "string" ? loc.split(",")[0].trim() : null),
      lat: toNum(pick(r, "lat", "latitude", "location.lat", "location.latitude")) ?? null,
      lng: toNum(pick(r, "lng", "lon", "long", "longitude", "location.lng", "location.lon", "location.longitude")) ?? null,
      rating: toNum(pick(r, "rating", "avg_rating", "stars")) ?? null,
      is_open: isOpen,
      opening_hours: pick(r, "opening_hours", "hours", "timings", "open_hours") ?? null,
      avg_prep_minutes: toNum(pick(r, "avg_prep_time", "avg_prep_minutes", "prep_time", "prep_time_minutes")) ?? null,
      image_url: pick(r, "image_url", "image", "img") ?? null,
      raw: r,
    });
  }

  for (const d of allDishes) {
    const id = pick(d, "id", "dish_id", "item_id");
    const rid = pick(d, "restaurant_id", "restaurantId", "rid", "restaurant");
    const name = pick(d, "name", "dish_name", "item_name", "title");
    if (id === undefined || rid === undefined || !name) { errors.push(`dish skipped (missing id/restaurant_id/name): ${JSON.stringify(d).slice(0, 120)}`); continue; }
    if (!seenR.has(String(rid))) { errors.push(`dish ${id} skipped: unknown restaurant ${rid}`); continue; }
    if (seenD.has(String(id))) { errors.push(`duplicate dish id ${id} skipped`); continue; }
    const diet = toDishDiet(d);
    if (!diet) { errors.push(`dish ${id} (${name}) skipped: veg/non-veg classification missing`); continue; }
    const price = toNum(pick(d, "price", "price_inr", "cost", "mrp"));
    if (price === undefined || price < 0) { errors.push(`dish ${id} skipped: invalid price`); continue; }
    const prep = toNum(pick(d, "prep_time", "prep_time_min", "prep_time_minutes", "prep_minutes", "preparation_time", "prepTimeMins"));
    if (prep === undefined) warnings.push(`dish ${id}: prep time missing, restaurant average used`);
    const jain = toBool(pick(d, "jain_friendly", "is_jain", "jain", "jain_option", "is_jain_friendly"));
    if (jain === undefined) warnings.push(`dish ${id}: Jain flag missing, treated as NOT Jain-friendly`);
    seenD.add(String(id));
    const rest = restaurants.find((r) => r.id === String(rid))!;
    dishes.push({
      id: String(id),
      restaurant_id: String(rid),
      name: String(name),
      description: String(pick(d, "description", "desc", "about") ?? ""),
      cuisine: pick(d, "cuisine") ?? rest.cuisines[0] ?? null,
      category: pick(d, "category", "course", "section", "menu_category") ?? menuSection(String(name)),
      diet_type: diet,
      jain_friendly: jain === true && diet === "veg",
      spice_level: toSpice(pick(d, "spice_level", "spice", "spiciness", "spicy_level"), spiceMax),
      allergens: toList(pick(d, "allergens", "allergen", "contains")),
      price: Math.round(price),
      prep_minutes: Math.round(prep ?? rest.avg_prep_minutes ?? 20),
      rating: toNum(pick(d, "rating", "avg_rating")) ?? null,
      is_available: toBool(pick(d, "is_available", "available", "in_stock", "availability")) ?? true,
      image_url: pick(d, "image_url", "image", "img") ?? null,
      raw: d,
    });
  }
  return { restaurants, dishes, errors, warnings };
}
