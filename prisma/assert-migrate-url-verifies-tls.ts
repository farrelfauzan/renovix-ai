/** What the check reads; every field is passed in so a test can set it without touching the process. */
type AssertMigrateUrlInput = {
  /** `process.argv` of the Prisma CLI run. */
  readonly argv: readonly string[];
  /** `process.env.NODE_ENV`. */
  readonly nodeEnv: string | undefined;
  /** Name of the variable the CLI takes its database URL from (`MIGRATE_DATABASE_URL` or `DATABASE_URL`). */
  readonly variableName: string;
  /** Value of that variable. */
  readonly url: string | undefined;
};

/** The NODE_ENV values that may migrate without a certificate-verifying URL (local databases). Any other, unset included, may not. */
const UNCHECKED_ENVIRONMENTS: readonly string[] = ["development", "test"];

/** Prisma CLI commands that connect to the database. `generate`, `validate` and `format` never do. */
const CONNECTING_COMMANDS: readonly string[] = ["migrate", "db"];

/** True when the URL asks the Prisma schema engine to verify the server certificate against a CA file. */
function isStrictTlsUrl(url: string): boolean {
  try {
    const { searchParams } = new URL(url);
    return (
      searchParams.get("sslmode") === "require" &&
      searchParams.get("sslaccept") === "strict" &&
      (searchParams.get("sslcert") ?? "") !== ""
    );
  } catch {
    return false;
  }
}

/**
 * RNX-435. The Prisma schema engine (`prisma migrate`, `prisma db`) ignores pg's `sslmode=verify-full&sslrootcert=...`
 * and accepts any certificate unless the URL says `sslmode=require&sslaccept=strict&sslcert=<CA file>`.
 * Outside development and test (production, staging, or NODE_ENV unset: it fails closed) a command that connects to the
 * database exits with a message when the URL it would use lacks those settings. The message names the variable only,
 * never the URL.
 */
export function assertMigrateUrlVerifiesTls({ argv, nodeEnv, variableName, url }: AssertMigrateUrlInput): void {
  if (nodeEnv !== undefined && UNCHECKED_ENVIRONMENTS.includes(nodeEnv)) return;
  if (!argv.slice(2).some((argument) => CONNECTING_COMMANDS.includes(argument))) return;
  if (url !== undefined && isStrictTlsUrl(url)) return;
  console.error(
    `${variableName} must verify the database certificate outside development and test: ` +
      "set sslmode=require, sslaccept=strict and sslcert=<path to the CA file> in it (RNX-435, see AGENTS.md).",
  );
  process.exit(1);
}
