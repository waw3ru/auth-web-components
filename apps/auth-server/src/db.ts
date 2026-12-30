/**
 * Database bootstrap — switches between PostgreSQL and SQLite based on
 * `DB_PROVIDER` from the environment.
 *
 * Better Auth 1.7 accepts an already-constructed database handle (a `pg.Pool`,
 * a `node:sqlite` DatabaseSync, a `bun:sqlite` Database, a Kysely Dialect, …).
 * We therefore build the handle here and hand it to `betterAuth({ database })`.
 *
 *   DB_PROVIDER=postgres → pg.Pool          → PostgresDialect  (transactions on)
 *   DB_PROVIDER=sqlite   → node:sqlite      → NodeSqliteDialect (transactions on)
 *                        → bun:sqlite       → BunSqliteDialect  (transactions on)
 */
import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

/** Non-null when the process runs under Bun. */
const isBun =
  typeof globalThis !== "undefined" &&
  typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

/** Resolved database handle + metadata handed to Better Auth. */
export interface DatabaseHandle {
  /** The raw handle — Better Auth detects the dialect from its shape. */
  database: unknown;
  /** Dialect name used for migrations and introspection. */
  type: "postgres" | "sqlite";
  /** Whether the adapter may wrap operations in transactions. */
  transaction: boolean;
}

/**
 * Builds the database handle described by `DB_PROVIDER`.
 *
 * For SQLite the parent directory of `SQLITE_PATH` is created on demand so a
 * fresh clone boots without manual `mkdir`.
 */
export async function createDatabaseHandle(): Promise<DatabaseHandle> {
  if (env.dbProvider === "postgres") {
    // `pg` is a peer dependency of Better Auth and is imported lazily so that
    // SQLite-only deployments never load the PostgreSQL driver.
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({
      connectionString: env.databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
    // Surface connection errors instead of silently leaking them as unhandled
    // rejections when the database restarts.
    pool.on("error", (err) => {
      console.error("[db] idle client error:", err.message);
    });
    return { database: pool, type: "postgres", transaction: true };
  }

  const filePath = path.resolve(env.sqlitePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  if (isBun) {
    const { Database } = await import("bun:sqlite");
    return {
      database: new Database(filePath, { create: true }),
      type: "sqlite",
      transaction: true,
    };
  }

  // Node ≥ 22 ships `node:sqlite` — no native build step required.
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(filePath);
  // WAL lets the example apps (separate processes) read the same file while
  // the auth server writes to it, without `SQLITE_BUSY` failures.
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");
  return {
    database: sqlite,
    type: "sqlite",
    transaction: true,
  };
}

/**
 * Creates the PostgreSQL database itself when it does not exist.
 *
 * Connects to the `postgres` maintenance database using the credentials parsed
 * from `DATABASE_URL`, then issues `CREATE DATABASE`. No-ops when the target
 * database already exists (SQLSTATE 42P04).
 */
export async function ensurePostgresDatabase(): Promise<boolean> {
  const url = new URL(env.databaseUrl);
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, "")) || "better_auth_db";
  const adminUrl = new URL(url.toString());
  adminUrl.pathname = "/postgres";

  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [
      dbName,
    ]);
    if (existing.rowCount && existing.rowCount > 0) return false;
    // Identifiers cannot be parameterised — validated against a strict charset.
    if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(dbName)) {
      throw new Error(`Unsafe database name in DATABASE_URL: "${dbName}"`);
    }
    await client.query(`CREATE DATABASE "${dbName}"`);
    return true;
  } finally {
    await client.end();
  }
}
