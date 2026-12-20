/**
 * Imports the dataset into the database (idempotent upserts).
 * Uses data/official/ if present, otherwise the synthetic data/dev/ set.
 *   npm run db:seed               -> auto-detect
 *   npm run db:seed -- ./some/dir -> explicit directory
 */
import { createDb, datasetDir, importDataset, migrate, readDatasetDir } from "@twiggy/core";

const explicit = process.argv[2];
const found = explicit ? { dir: explicit, official: true } : datasetDir(process.cwd());
if (!found) {
  console.error("No dataset found. Put the official files in data/official/ or run `npm run dataset:dev`.");
  process.exit(1);
}
const db = await createDb();
await migrate(db);
const { restaurants, dishes, files } = readDatasetDir(found.dir);
console.log(`importing ${found.official ? "OFFICIAL" : "SYNTHETIC DEV"} dataset from ${found.dir} (${files.join(", ")})`);
const report = await importDataset(db, restaurants, dishes);
console.log(JSON.stringify({ ...report, errors: report.errors.slice(0, 20), error_count: report.errors.length, warnings: report.warnings.slice(0, 5), warning_count: report.warnings.length }, null, 2));
await db.close();
