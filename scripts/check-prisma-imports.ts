// Prisma import check (RX-132, RNX-142, RNX-143, AGENTS.md "Repositories"), a step of `bun run check`.
// Only a repository (`apps/api/src/app/<module>/repository/*.repository.ts`, one folder below app/) and the Prisma
// module (everything under `apps/api/src/app/prisma/`) may import PrismaService or the generated Prisma client. Every
// other `.ts` file of apps/api/src is read with the TypeScript parser, and a file that has such an import fails the
// check, named. There is no exception list (RNX-142 removed it with the last file on it).
// What counts as such an import: a top-level `import` (named, default, namespace or side-effect) or `export ... from`
// whose module path is `<anything>/prisma/prisma.service` or `./prisma.service` (with or without a .ts/.js/.mts/.cts/
// .mjs/.cjs ending), or `@generated/prisma/...` or `<anything>/generated/prisma[/...]` (the alias and any relative
// path to apps/api/src/generated). Allowed everywhere: `import type`, an import whose every name is marked `type`
// (`import { type X }`), and `export type { ... } from`; a service has to name the row types a repository returns
// (D94). Any other `export ... from` of those paths (`export { X }`, `export { type X }`, `export *`) fails.
// RNX-143: the query builder is forbidden in the same files, also as a type: any top-level `import` or `export ... from`
// (value, `import type`, `import { type X }`, `export type`, side-effect) whose module path is `<anything>/prisma/
// query-builder`, `<anything>/prisma/query-builder.types`, `./query-builder` or `./query-builder.types` (with or without
// a .ts/.js/.mts/.cts/.mjs/.cjs ending) fails; a service has no reason to name the builder. The page shape
// (`app/prisma/paginated.ts`, a type with no query) is not covered and may be imported anywhere.
// Not read (a file or form below is never failed by this check):
// - files outside apps/api/src (apps/api/test, prisma/ and its seeds, scripts/, other apps); `*.spec.ts` and `*.d.ts`
//   files; the generated client itself (apps/api/src/generated);
// - `require()`, `import x = require()`, dynamic `import()` and `import("...")` type references (none of them names
//   PrismaService, the generated client or the query builder in apps/api/src today);
// - `@prisma/client` and `@prisma/client/runtime/...` (the client is generated into apps/api/src/generated; Decimal
//   comes from the runtime, D94), and `@prisma/adapter-pg`;
// - a path that reaches PrismaService, the client or the query builder through another module: a file of app/prisma/
//   or a repository that hands out a client or a builder (e.g. lib/auth.ts gets Better Auth's client from
//   app/prisma/better-auth-prisma.ts), a value whose type is the builder's (a repository method that returns one), or
//   any other re-exporting file under a different name; the re-exporting file itself is read like any other;
// - a path alias or a path that does not end in `prisma/query-builder` (e.g. a renamed copy of the builder);
// - a service that runs a query on the transaction it gets from TransactionService.run: that needs no import, so
//   review holds it.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dir, "..");
const SRC = "apps/api/src";
const ALLOWED = /^apps\/api\/src\/app\/(prisma\/|[^/]+\/repository\/[^/]+\.repository\.ts$)/;
const FORBIDDEN = /(^|\/)prisma\/prisma\.service(\.[cm]?[jt]s)?$|^\.\/prisma\.service(\.[cm]?[jt]s)?$|(^@|\/)generated\/prisma(\/|$)/;
// RNX-143: forbidden in every form, `import type` included.
const BUILDER = /((^|\/)prisma\/|^\.\/)query-builder(\.types)?(\.[cm]?[jt]s)?$/;

function hasForbiddenImport(file: string): boolean {
  const source = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true);
  return source.statements.some((s) => {
    if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || !s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier)) return false;
    if (BUILDER.test(s.moduleSpecifier.text)) return true;
    if (!FORBIDDEN.test(s.moduleSpecifier.text)) return false;
    if (ts.isExportDeclaration(s)) return !s.isTypeOnly;
    const clause = s.importClause;
    if (!clause) return true; // side-effect import
    if (clause.isTypeOnly) return false;
    const named = clause.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : undefined;
    return !!clause.name || !named || named.some((e) => !e.isTypeOnly);
  });
}

const files = (readdirSync(join(ROOT, SRC), { recursive: true }) as string[])
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts") && !f.endsWith(".d.ts") && !f.startsWith("generated/"))
  .map((f) => `${SRC}/${f}`)
  .filter((f) => !ALLOWED.test(f))
  .sort();
const found = files.filter(hasForbiddenImport);

if (found.length) {
  console.error(`Prisma imports: ${found.length} file(s) outside a repository import PrismaService, the generated Prisma client or the query builder:`);
  for (const f of found) console.error(`  ${f}`);
  console.error("Reach the database through a repository (see AGENTS.md); `import type` is allowed, except of the query builder.");
  process.exit(1);
}
console.log(`Prisma imports: no import of PrismaService, the generated Prisma client or the query builder outside a repository in ${files.length} files.`);
