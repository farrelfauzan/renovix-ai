import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** What the Prisma CLI printed and how it ended. */
export type PrismaCliResult = {
  readonly status: number | null;
  readonly output: string;
};

const REPO_ROOT = join(__dirname, "../../..");

/**
 * Runs `npx prisma <args>` from the repository root with exactly `env` (plus PATH and HOME), never the test run's own
 * environment, so a real `DATABASE_URL` or `MIGRATE_DATABASE_URL` of the host cannot reach it (RNX-435).
 */
export function runPrismaCli({ args, env }: { args: readonly string[]; env: Record<string, string> }): PrismaCliResult {
  const actualRun = spawnSync("npx", ["--no", "prisma", ...args], {
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
    encoding: "utf8",
    timeout: 120_000,
  });
  return { status: actualRun.status, output: `${actualRun.stdout}${actualRun.stderr}` };
}
