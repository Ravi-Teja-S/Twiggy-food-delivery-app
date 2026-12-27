import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { withCompetitionService } from "./competition-service.js";

// Keep the original scoring and inputs independent of later runner changes.
const baseline = "2099cf168d8d5c9f8084b9872738aab56ede6daa";
const variant = process.argv[2];
if (variant !== "original" && variant !== "current") {
  throw new Error("Choose original or current. Each run uses the live Sarvam API.");
}
const local = existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")) : {};
for (const name of ["SARVAM_API_KEY", "SARVAM_MODEL", "SARVAM_API_BASE_URL"]) {
  if (local[name]) process.env[name] ??= local[name];
}
if (!process.env.SARVAM_API_KEY) throw new Error("Missing SARVAM_API_KEY");
const output = resolve(".next", "eval-" + variant + ".json");

async function evaluate(baseUrl: string) {
  const tmp = mkdtempSync(".next/evaluator-");
  try {
    if (variant === "original") {
      mkdirSync(join(tmp, "scripts"));
      mkdirSync(join(tmp, "src/lib"), { recursive: true });
      for (const file of ["scripts/eval.ts", "intents.json", "src/lib/guardrails.ts", "src/lib/http.ts", "tsconfig.json", "package.json"]) {
        writeFileSync(join(tmp, file), execFileSync("git", ["show", baseline + ":" + file]));
      }
    }
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith("EVAL_")) delete env[key];
    // The app must continue serving HTTP while the evaluator runs.
    await new Promise<void>((done, reject) => {
      const child = spawn(process.execPath, ["--import", "tsx", "scripts/eval.ts"], {
        cwd: variant === "original" ? tmp : process.cwd(),
        env: { ...env, __NEXT_PROCESSED_ENV: "true", EVAL_BASE_URL: baseUrl, EVAL_OUTPUT: output },
        stdio: "inherit",
      });
      child.once("error", reject);
      child.once("exit", code => code === 0 ? done() : reject(new Error("Evaluator exited with " + code)));
    });
    const { report } = JSON.parse(readFileSync(output, "utf8"));
    if (report.runStatus !== "complete" || report.intentsRun !== 40 || report.constraintViolations) {
      throw new Error("Check the evaluation report at " + output);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

await withCompetitionService(async baseUrl => {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/seed.ts"], { stdio: "inherit" });
  await evaluate(baseUrl);
}).then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
