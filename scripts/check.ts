// `bun run check`: the local check set (docs/testing.md). Exit 0 only if every step passes.
// Never runs `docker build` (kept separate on purpose, D29).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DUMMY_DB = "postgresql://x:x@localhost:5/x";
const PROGRAMS = [
  "apps/api/tsconfig.app.json",
  "apps/api/tsconfig.spec.json",
  "apps/chat/tsconfig.json",
  "apps/chat/tsconfig.spec.json",
  "apps/back-office/tsconfig.json",
  "apps/back-office/tsconfig.spec.json",
  "apps/landing/tsconfig.json",
  // apps/landing/tsconfig.spec.json is left out: it fails with TS6310 on its own (no specs, broken reference).
];
// RNX-12: these programs have no baseline. Any type error fails the step, even one already in main.
const NO_BASELINE = new Set([
  "apps/chat/tsconfig.json",
  "apps/chat/tsconfig.spec.json",
  "apps/landing/tsconfig.json",
]);

// A closed stdout/stderr (the parent went away) must never abort the cleanup: swallow write errors and SIGPIPE.
process.on("SIGPIPE", () => {});
for (const stream of [process.stdout, process.stderr]) stream.on?.("error", () => {});
for (const m of ["log", "warn", "error"] as const) {
  const orig = console[m].bind(console);
  console[m] = (...args: unknown[]) => {
    try {
      orig(...args);
    } catch {}
  };
}

type Env = Record<string, string | undefined>;
const env: Env = { ...process.env };
env.DATABASE_URL ??= DUMMY_DB; // prisma.config.ts needs DATABASE_URL to exist
env.NX_DAEMON = "false"; // no nx daemon left running after the check

let child: ReturnType<typeof Bun.spawn> | undefined;
const cleanups: Array<() => Promise<void> | void> = [];
let cleanupRun: Promise<void> | undefined; // set while a cleanup is in progress (normal path or signal)
let pendingExit: number | undefined; // set by a signal: exit with this code once the cleanup is done

/** Cleanup commands run in their own process group (detached), so a Ctrl-C that signals the whole
 * foreground group cannot kill them. Returns the exit code. */
function detached(cmd: string[], opts: { cwd?: string; env?: Env } = {}): Promise<number> {
  return new Promise((done) => {
    const c = spawn(cmd[0], cmd.slice(1), { cwd: opts.cwd ?? ROOT, env: opts.env ?? env, detached: true, stdio: "ignore" });
    c.on("error", () => done(127));
    c.on("close", (code) => done(code ?? 1));
  });
}

function cleanup(): Promise<void> {
  cleanupRun ??= (async () => {
    while (cleanups.length) {
      try {
        await cleanups.pop()!();
      } catch (e) {
        console.error("cleanup failed:", e);
      }
    }
  })().finally(() => {
    cleanupRun = undefined;
    if (pendingExit !== undefined) process.exit(pendingExit);
  });
  return cleanupRun;
}
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    pendingExit ??= sig === "SIGINT" ? 130 : 143;
    if (cleanupRun) return void console.error(`\n${sig}: cleanup in progress, please wait`);
    console.error(`\n${sig}: cleaning up`);
    child?.kill();
    await cleanup();
  });
}
/** After a signal the cleanup owns the process: do not start anything new, it exits when done. */
const halted = () => (pendingExit === undefined ? undefined : new Promise<never>(() => {}));

/** Run a command; output goes to the terminal. Returns the exit code. */
async function run(cmd: string[], opts: { cwd?: string; env?: Env } = {}) {
  await halted();
  child = Bun.spawn(cmd, { cwd: opts.cwd ?? ROOT, env: opts.env ?? env, stdio: ["inherit", "inherit", "inherit"] });
  const code = await child.exited;
  child = undefined;
  return code;
}

/** Run a command and capture stdout+stderr. */
async function capture(cmd: string[], cwd: string) {
  await halted();
  child = Bun.spawn(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const code = await child.exited;
  child = undefined;
  return { code, out: out + err };
}

// ---- steps ----

async function testStep(): Promise<boolean> {
  const testEnv: Env = { ...env };
  if (env.TEST_DATABASE_URL) {
    console.log("Test database: using TEST_DATABASE_URL as given (no container started)");
  } else {
    if ((await capture(["docker", "info"], ROOT)).code !== 0) {
      console.error("Docker is not available and TEST_DATABASE_URL is not set: cannot get a test database.");
      return false;
    }
    const project = `renovix-check-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
    const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const port = probe.port;
    probe.stop(true);
    testEnv.TEST_DB_PORT = String(port);
    testEnv.TEST_DATABASE_URL = `postgresql://renovix:renovix_test@127.0.0.1:${port}/renovix_test`;
    const compose = ["docker", "compose", "-f", "docker-compose.test.yml", "-p", project];
    cleanups.push(async () => {
      console.log(`Test database: removing compose project ${project}`);
      await detached([...compose, "down", "-v"], { env: testEnv });
    });
    console.log(`Test database: own compose project ${project} on 127.0.0.1:${port} (removed at the end)`);
    if ((await run([...compose, "up", "-d", "--wait"], { env: testEnv })) !== 0) {
      await cleanup();
      return false;
    }
  }
  const code = await run(["npx", "nx", "run", "api:test", "--skip-nx-cache"], { env: testEnv });
  await cleanup();
  return code === 0;
}

async function backOfficeTestStep(): Promise<boolean> {
  return (await run(["npx", "nx", "run", "back-office:test", "--skip-nx-cache"])) === 0;
}

async function chatTestStep(): Promise<boolean> {
  return (await run(["npx", "nx", "run", "chat:test", "--skip-nx-cache"])) === 0;
}

type Err = { key: string; line: string };

/** One tsc program -> errors. Key = file, TS code, first message line (no line:column). */
async function tsc(cwd: string, program: string): Promise<{ errs: Err[]; ok: boolean; raw: string }> {
  if (!existsSync(join(cwd, program))) return { errs: [], ok: true, raw: "" };
  const { code, out } = await capture(["npx", "tsc", "--noEmit", "--pretty", "false", "-p", program], cwd);
  const errs: Err[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^(?:(.+?)\(\d+,\d+\): )?error (TS\d+): (.*)$/);
    if (!m) continue;
    // paths inside messages (node_modules) must not depend on which checkout ran tsc
    const msg = m[3].replaceAll(cwd, "<root>").replaceAll(ROOT, "<root>");
    errs.push({ key: `${program}\t${m[1] ?? ""}\t${m[2]}\t${msg}`, line: line.replaceAll(cwd, ".") });
  }
  return { errs, ok: code === 0 || errs.length > 0, raw: out };
}

async function withBaseline<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const fetched = await capture(["git", "fetch", "origin", "main"], ROOT);
  const ref = await capture(["git", "rev-parse", "--verify", "origin/main"], ROOT);
  if (ref.code !== 0) throw new Error(`no origin/main to compare against (git fetch failed: ${fetched.out.trim()})`);
  if (fetched.code !== 0) console.warn(`warning: git fetch origin main failed, using the local origin/main ref (${ref.out.trim().slice(0, 7)})`);
  const tmp = mkdtempSync(join(tmpdir(), `renovix-check-baseline-${process.pid}-`));
  const dir = join(tmp, "wt");
  cleanups.push(async () => {
    for (const nm of ["node_modules", ...readdirSync(join(ROOT, "apps")).map((a) => `apps/${a}/node_modules`)]) {
      rmSync(join(dir, nm), { force: true }); // unlink the symlink only, never the target
    }
    await detached(["git", "worktree", "remove", "--force", dir]);
    rmSync(tmp, { recursive: true, force: true });
  });
  const add = await capture(["git", "worktree", "add", "--detach", dir, "origin/main"], ROOT);
  if (add.code !== 0) throw new Error(`git worktree add failed: ${add.out}`);
  for (const nm of ["node_modules", ...readdirSync(join(ROOT, "apps")).map((a) => `apps/${a}/node_modules`)]) {
    // an app that exists only on this branch has no folder in the baseline
    if (existsSync(join(ROOT, nm)) && existsSync(dirname(join(dir, nm)))) symlinkSync(join(ROOT, nm), join(dir, nm));
  }
  const gen = await capture(["npx", "prisma", "generate"], dir);
  if (gen.code !== 0) throw new Error(`prisma generate failed in the baseline worktree:\n${gen.out}`);
  console.log(`Baseline: origin/main ${ref.out.trim().slice(0, 7)} in ${dir}`);
  try {
    return await fn(dir);
  } finally {
    await cleanup();
  }
}

async function typecheckStep(): Promise<boolean> {
  for (const p of PROGRAMS) {
    if (!existsSync(join(ROOT, p))) {
      console.error(`Missing tsconfig: ${p}`);
      return false;
    }
  }
  let failed = false;
  const base = await withBaseline(async (dir) => {
    const r: Record<string, Awaited<ReturnType<typeof tsc>>> = {};
    for (const p of PROGRAMS) r[p] = await tsc(dir, p);
    return r;
  });
  // A file that git sees as renamed since origin/main keeps its baseline errors under the new path.
  const renamed = new Map<string, string>();
  const diff = await capture(["git", "diff", "-M", "--diff-filter=R", "--name-status", "origin/main"], ROOT);
  for (const line of diff.out.split("\n")) {
    const [, from, to] = line.split("\t");
    if (to) renamed.set(from, to);
  }
  for (const p of PROGRAMS) {
    const cur = await tsc(ROOT, p);
    const counts = new Map<string, number>();
    for (const e of NO_BASELINE.has(p) ? [] : base[p].errs) {
      const [program, file, ...rest] = e.key.split("\t");
      const key = [program, renamed.get(file) ?? file, ...rest].join("\t");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const known: Err[] = [];
    const fresh: Err[] = [];
    for (const e of cur.errs) {
      const n = counts.get(e.key) ?? 0;
      if (n > 0) {
        counts.set(e.key, n - 1);
        known.push(e);
      } else fresh.push(e);
    }
    console.log(`\n-- ${p}: ${cur.errs.length} error(s), ${known.length} in baseline, ${fresh.length} NEW`);
    if (known.length) console.log("baseline (not failing):\n" + known.map((e) => "  " + e.line).join("\n"));
    if (fresh.length) console.log("NEW:\n" + fresh.map((e) => "  " + e.line).join("\n"));
    if (!cur.ok) console.log(`tsc failed without parseable errors:\n${cur.raw}`);
    if (fresh.length || !cur.ok) failed = true;
  }
  return !failed;
}

const steps: Array<[string, () => Promise<boolean>]> = [
  ["module layout", async () => (await run(["bun", "scripts/check-module-layout.ts"])) === 0],
  ["helper rule", async () => (await run(["bun", "scripts/check-helper-rule.ts"])) === 0],
  ["prisma imports", async () => (await run(["bun", "scripts/check-prisma-imports.ts"])) === 0],
  ["request bodies", async () => (await run(["bun", "scripts/check-request-bodies.ts"])) === 0],
  // RNX-388: no `any` type in apps/api/src non-spec files (D475: a check.ts step, not ESLint).
  ["typed any", async () => (await run(["bun", "scripts/check-typed-any.ts"])) === 0],
  // RNX-74: the design tokens and logo assets in the three apps match design/tokens.json (defined once).
  ["design assets", async () => (await run(["bun", "scripts/generate-design-assets.ts", "--check"])) === 0],
  ["design contrast", async () => (await run(["bun", "scripts/check-design-contrast.ts"])) === 0],
  ["prisma generate", async () => (await run(["bun", "run", "prisma:generate"])) === 0],
  ["prisma validate", async () => (await run(["bunx", "prisma", "validate"])) === 0],
  ["api tests", testStep],
  ["back-office tests", backOfficeTestStep],
  ["chat tests", chatTestStep],
  ["typecheck (vs origin/main baseline)", typecheckStep],
];

const started = Date.now();
const results: Array<[string, boolean]> = [];
for (const [name, fn] of steps) {
  console.log(`\n========== ${name} ==========`);
  let ok = false;
  try {
    ok = await fn();
  } catch (e) {
    console.error(`${name}: ${e instanceof Error ? e.message : e}`);
  }
  await cleanup();
  results.push([name, ok]);
}

console.log("\n========== summary ==========");
for (const [name, ok] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
const failedNames = results.filter(([, ok]) => !ok).map(([n]) => n);
console.log(`(${Math.round((Date.now() - started) / 1000)}s)`);
if (failedNames.length) {
  console.error(`check FAILED: ${failedNames.join(", ")}`);
  process.exit(1);
}
console.log("check passed");
