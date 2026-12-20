import { createDb, migrate } from "@twiggy/core";

const db = await createDb();
const applied = await migrate(db);
console.log(applied.length ? `applied migrations: ${applied.join(", ")}` : "database is up to date");
await db.close();
