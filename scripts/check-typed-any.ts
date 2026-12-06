// Typed any check (RNX-388, D475), a step of `bun run check` (a check.ts step, not ESLint).
// Reads every `.ts` file of apps/api/src (recursively; `*.spec.ts` files and the generated Prisma client in
// apps/api/src/generated are not read). On each line it looks for
// these forms: `: any` (also `:any`, no space), `as any`, `<any>`, `any[]` and `any` as a later type argument
// (after a comma: `Record<string, any>`, `Map<string, any>`; RNX-398), and fails and names `apps/api/src/...:<line>`
// with the trimmed line, unless the occurrence is not a real type:
//   1. the line is a comment line (its trimmed text starts with `//`, `/*` or `*`);
//   2. `:any`, `: any` or `as any` is directly followed by a letter, digit or underscore (`: anywhere`, `as anyway`), or
//      `as any` and `any[]` directly follow one (`has any`, `Company[]`).
// A line is a hit when at least one real occurrence remains. There is no exception list. An optional first
// argument names another checkout root to read (e.g. a scratch copy).
// Not looked at: `any` in a union (`string | any`), as a default (`<T = any>`) or as the first type argument
// (`Foo<any, string>`), other apps and packages, spec files, and whether a type is right: it is a text match, so a `: any`
// inside a string or after code on a comment line is a hit when it is on a line that is not a comment line.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(process.argv[2] ?? join(import.meta.dir, ".."));
const SRC = "apps/api/src";
const ANY_PATTERNS: RegExp[] = [
  /:\s*any(?![\w$])/,
  /(?<![\w$])as any(?![\w$])/,
  /<any>/,
  /(?<![\w$])any\[\]/,
  /,\s*any\s*[>,]/,
];
const COMMENT_PREFIXES: readonly string[] = ["//", "/*", "*"];

/** Whether a line is a comment line (its trimmed text starts with a comment marker). */
function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return COMMENT_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** Whether a line holds at least one real `any` occurrence outside comment lines. */
function hasAnyType(line: string): boolean {
  if (isCommentLine(line)) return false;
  return ANY_PATTERNS.some((pattern) => pattern.test(line));
}

/** The `.ts` files under the source folder that are read by this check, relative to it. */
function listSourceFiles(root: string): string[] {
  const entries = readdirSync(join(root, SRC), { recursive: true }) as string[];
  return entries.filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts") && !file.startsWith("generated/")).sort();
}

/** The hit lines of one file, as `apps/api/src/<file>:<line>: <trimmed text>`. */
function findHitsInFile(root: string, file: string): string[] {
  const lines = readFileSync(join(root, SRC, file), "utf8").split("\n");
  const hits: string[] = [];
  lines.forEach((line, index) => {
    if (hasAnyType(line)) hits.push(`${SRC}/${file}:${index + 1}: ${line.trim()}`);
  });
  return hits;
}

const files = listSourceFiles(ROOT);
const hits = files.flatMap((file) => findHitsInFile(ROOT, file));

if (hits.length) {
  console.error(`Typed any: ${hits.length} \`any\` type(s) in ${SRC}:`);
  for (const hit of hits) console.error(`  ${hit}`);
  console.error("Remove the `any`: use a real type, or `unknown` and narrow it.");
  process.exit(1);
}
console.log(`Typed any: no \`any\` type in ${files.length} non-spec .ts files of ${SRC}.`);
