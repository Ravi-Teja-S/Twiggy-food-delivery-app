import nextEnv from "@next/env";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";

nextEnv.loadEnvConfig(process.cwd());

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required. Copy .env.example to .env.local and configure it.");
}

const pool = new Pool({ connectionString });
try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  for (const version of ["001_initial", "002_allow_zero_spice", "003_chat_confirmation_state", "004_user_shopping_state", "005_conversation_search_city", "006_google_routes_usage", "007_order_pin", "008_account_details", "009_auth_sessions"]) {
    const existing = await pool.query("SELECT 1 FROM schema_migrations WHERE version = $1", [version]);
    if (existing.rowCount === 0) {
      const sql = await readFile(join(process.cwd(), "migrations", `${version}.sql`), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      console.log(`Applied migration ${version}.`);
    } else {
      console.log(`Migration ${version} already applied.`);
    }
  }
} finally {
  await pool.end();
}
