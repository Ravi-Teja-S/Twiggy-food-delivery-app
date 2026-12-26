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
    for (const path of ["src", "images", "dishes.json", "package.json", "tsconfig.json", "next.config.ts"]) {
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
    // Next needs the actual port to construct the origin for cookie mutations.
    const server = createServer();
    let app: ReturnType<typeof next> | undefined;
    try {
      await new Promise<void>(resolve => server.listen(0, "localhost", resolve));
      const endpoint = server.address();
      if (!endpoint || typeof endpoint === "string") throw new Error("Missing server port.");
      app = next({
        dir, dev: true, hostname: "localhost", port: endpoint.port,
        conf: { serverExternalPackages: ["pg"], experimental: { turbopackFileSystemCacheForDev: false } },
      });
      server.on("request", app.getRequestHandler());
      await app.prepare();
      await run(`http://localhost:${endpoint.port}`, db);
    } finally {
      server.close();
      server.closeAllConnections();
      await db.end();
      await app?.close();
    }
  } finally {
    try {
      if (container) docker("stop", "-t", "1", container);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
