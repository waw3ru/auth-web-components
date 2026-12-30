/**
 * Standalone database bootstrap: `npm run setup:db:sqlite` / `:postgres`.
 *
 *   • PostgreSQL — creates `better_auth_db` when missing, then migrates.
 *   • SQLite     — creates the file/directory, then migrates.
 *
 * Safe to run repeatedly; existing tables/columns are left untouched.
 */
import { env } from "../env.js";
import { ensurePostgresDatabase } from "../db.js";
import { getAuth } from "../auth.js";

async function main(): Promise<void> {
  console.log(`[setup-db] provider=${env.dbProvider}`);

  if (env.dbProvider === "postgres") {
    const created = await ensurePostgresDatabase();
    console.log(
      created
        ? `[setup-db] created database for ${new URL(env.databaseUrl).pathname.slice(1)}`
        : "[setup-db] database already exists",
    );
    console.log(`[setup-db] url=${env.databaseUrl}`);
  } else {
    console.log(`[setup-db] sqlite file=${env.sqlitePath}`);
  }

  const auth = await getAuth();
  const context = await auth.$context;
  await context.runMigrations();

  console.log("[setup-db] migrations applied — schema is up to date");
  process.exit(0);
}

main().catch((error) => {
  console.error("[setup-db] failed:", error);
  process.exit(1);
});
