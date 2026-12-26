import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import next from "next";
import { Client } from "pg";

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

export async function withCompetitionService(run: (baseUrl: string, db: Client) => Promise<void>) {
  const password = randomUUID();
  mkdirSync(".next", { recursive: true });
  const dir = mkdtempSync(".next/competition-");
  let container: string | undefined;
  try {
    for (const path of ["src", "package.json", "tsconfig.json", "next.config.ts"]) {
      cpSync(path, `${dir}/${path}`, { recursive: true });
    }
    container = docker("run", "--rm", "-d", "-p", "127.0.0.1::5432",
      "-e", `POSTGRES_PASSWORD=${password}`, "postgres:17-alpine");
    const address = docker("port", container, "5432/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Expected a local PostgreSQL port.");
    process.env.DATABASE_URL = `postgres://postgres:${password}@${address}/postgres`;
    process.env.GOOGLE_ROUTES_API_KEY = "";
    for (let attempt = 0; ; attempt++) {
      try {
        docker("exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres");
        break;
      } catch (error) {
        if (attempt >= 40) throw error;
        await sleep(500);
      }
    }
    execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], { stdio: "inherit" });
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const app = next({ dir, dev: true, hostname: "127.0.0.1" });
    const server = createServer(app.getRequestHandler());
    try {
      await app.prepare();
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const endpoint = server.address();
      if (!endpoint || typeof endpoint === "string") throw new Error("Missing server port.");
      await run(`http://127.0.0.1:${endpoint.port}`, db);
    } finally {
      server.close();
      server.closeAllConnections();
      await db.end();
      await app.close();
    }
  } finally {
    try {
      if (container) docker("stop", "-t", "1", container);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
