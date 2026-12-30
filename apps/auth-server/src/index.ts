/**
 * Auth server entry point.
 *
 * Boot sequence:
 *   1. load `.env`
 *   2. ensure the target database exists (PostgreSQL only) + migrate schema
 *   3. start the HTTP server (Node or Bun)
 */
import { env } from "./env.js";
import { ensurePostgresDatabase } from "./db.js";
import { getAuth } from "./auth.js";
import { startServer } from "./server.js";

async function main(): Promise<void> {
  console.log(
    `[auth-server] booting · NODE_ENV=${env.nodeEnv} · DB_PROVIDER=${env.dbProvider}`,
  );

  if (env.dbProvider === "postgres") {
    const created = await ensurePostgresDatabase();
    if (created) console.log("[auth-server] created database from DATABASE_URL");
  }

  const auth = await getAuth();

  if (env.autoMigrate) {
    const context = await auth.$context;
    await context.runMigrations();
    console.log("[auth-server] database schema is up to date");
  }

  await startServer(auth);

  console.log(`[auth-server] branding  → ${env.baseURL}/api/config/branding`);
  if (env.exposeDevTokens) {
    console.log(
      `[auth-server] dev tokens → ${env.baseURL}/api/dev/last-token?identifier=<email|phone>`,
    );
  }
}

main().catch((error) => {
  console.error("[auth-server] failed to start:", error);
  process.exitCode = 1;
});
