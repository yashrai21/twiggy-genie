import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/db.js";
import { looksLikeInjection } from "../domain/untrusted.js";
import { parseCsv } from "./csv.js";
import { normalizeDataset } from "./normalize.js";

/** Finds restaurants/dishes files (JSON preferred, CSV accepted) in a directory. */
export function readDatasetDir(dir: string) {
  const files = readdirSync(dir);
  const find = (re: RegExp) => files.find((f) => re.test(f.toLowerCase()));
  const load = (f: string | undefined): any[] => {
    if (!f) return [];
    const text = readFileSync(join(dir, f), "utf8");
    if (f.toLowerCase().endsWith(".csv")) return parseCsv(text);
    const json = JSON.parse(text);
    return Array.isArray(json) ? json : json.restaurants ?? json.dishes ?? json.data ?? json.items ?? [];
  };
  const restFile = find(/restaurant.*\.json$/) ?? find(/restaurant.*\.csv$/);
  const dishFile = find(/(dish|menu|item).*\.json$/) ?? find(/(dish|menu|item).*\.csv$/);
  // A single combined JSON file: { restaurants: [...], dishes: [...] }
  const combined = !restFile && find(/\.json$/);
  if (combined) {
    const json = JSON.parse(readFileSync(join(dir, combined), "utf8"));
    return { restaurants: json.restaurants ?? [], dishes: json.dishes ?? [], files: [combined] };
  }
  return { restaurants: load(restFile), dishes: load(dishFile), files: [restFile, dishFile].filter(Boolean) as string[] };
}

export function datasetDir(root: string): { dir: string; official: boolean } | null {
  const official = join(root, "data", "official");
  if (existsSync(official) && readdirSync(official).some((f) => /\.(json|csv)$/i.test(f))) return { dir: official, official: true };
  const dev = join(root, "data", "dev");
  if (existsSync(dev)) return { dir: dev, official: false };
  return null;
}

export async function importDataset(db: Db, rawRestaurants: any[], rawDishes: any[]) {
  const ds = normalizeDataset(rawRestaurants, rawDishes);
  await db.tx(async (q) => {
    for (const r of ds.restaurants) {
      await q.query(
        `INSERT INTO restaurants (id,name,description,cuisines,city,area,lat,lng,rating,is_open,opening_hours,avg_prep_minutes,image_url,raw)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, cuisines=EXCLUDED.cuisines, city=EXCLUDED.city,
           area=EXCLUDED.area, lat=EXCLUDED.lat, lng=EXCLUDED.lng, rating=EXCLUDED.rating, is_open=EXCLUDED.is_open,
           opening_hours=EXCLUDED.opening_hours, avg_prep_minutes=EXCLUDED.avg_prep_minutes, image_url=EXCLUDED.image_url, raw=EXCLUDED.raw`,
        [r.id, r.name, r.description, r.cuisines, r.city, r.area, r.lat, r.lng, r.rating, r.is_open, r.opening_hours, r.avg_prep_minutes, r.image_url, JSON.stringify(r.raw)],
      );
    }
    for (const d of ds.dishes) {
      await q.query(
        `INSERT INTO dishes (id,restaurant_id,name,description,cuisine,category,diet_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating,is_available,image_url,raw)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id, name=EXCLUDED.name, description=EXCLUDED.description, cuisine=EXCLUDED.cuisine,
           category=EXCLUDED.category, diet_type=EXCLUDED.diet_type, jain_friendly=EXCLUDED.jain_friendly, spice_level=EXCLUDED.spice_level,
           allergens=EXCLUDED.allergens, price=EXCLUDED.price, prep_minutes=EXCLUDED.prep_minutes, rating=EXCLUDED.rating,
           is_available=EXCLUDED.is_available, image_url=EXCLUDED.image_url, raw=EXCLUDED.raw`,
        [d.id, d.restaurant_id, d.name, d.description, d.cuisine, d.category, d.diet_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating, d.is_available, d.image_url, JSON.stringify(d.raw)],
      );
    }
  });
  return {
    restaurants: ds.restaurants.length,
    dishes: ds.dishes.length,
    closed_restaurants: ds.restaurants.filter((r) => !r.is_open).length,
    injection_flagged_descriptions: ds.restaurants.filter((r) => looksLikeInjection(r.description)).length + ds.dishes.filter((d) => looksLikeInjection(d.description) || looksLikeInjection(d.name)).length,
    errors: ds.errors,
    warnings: ds.warnings,
  };
}
