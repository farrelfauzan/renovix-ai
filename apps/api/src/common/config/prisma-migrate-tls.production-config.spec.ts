import { runPrismaCli } from "../../../test/run-prisma-cli";

// RNX-435 AC3: in production the Prisma CLI refuses to run a connecting command (migrate, db) with a URL that does not
// verify the certificate, before it connects, and its message names the variable but shows no part of the URL.
const INPUT_USER = "rx435user";
const INPUT_PASSWORD = "rx435secretpassword";
const INPUT_HOST = "rx435-unreachable-host.invalid";
const PLAIN_URL = `postgresql://${INPUT_USER}:${INPUT_PASSWORD}@${INPUT_HOST}:5432/rx435`;
const SECRET_PARTS = [INPUT_USER, INPUT_PASSWORD, INPUT_HOST, "rx435"];

describe("RNX-435 AC3: the Prisma CLI needs a certificate-verifying URL in production", () => {
  it.each([
    ["DATABASE_URL", { DATABASE_URL: PLAIN_URL }],
    ["MIGRATE_DATABASE_URL", { DATABASE_URL: "unused", MIGRATE_DATABASE_URL: PLAIN_URL }],
    ["MIGRATE_DATABASE_URL", { MIGRATE_DATABASE_URL: `${PLAIN_URL}?sslmode=require&sslaccept=accept_invalid_certs&sslcert=/x.pem` }],
    ["MIGRATE_DATABASE_URL", { MIGRATE_DATABASE_URL: `${PLAIN_URL}?sslmode=verify-full&sslrootcert=/x.pem` }],
    ["MIGRATE_DATABASE_URL", { MIGRATE_DATABASE_URL: `${PLAIN_URL}?sslmode=require&sslaccept=strict` }],
  ])("exits before connecting and names %s without showing the URL", (variableName, inputEnv) => {
    const actualRun = runPrismaCli({ args: ["migrate", "status"], env: { NODE_ENV: "production", ...inputEnv } });

    expect(actualRun.status).not.toBe(0);
    expect(actualRun.output).toContain(`${variableName} must verify the database certificate`);
    expect(actualRun.output).not.toMatch(/P1001|Datasource|Can't reach/);
    SECRET_PARTS.forEach((secretPart) => expect(actualRun.output).not.toContain(secretPart));
  });

  it("applies to prisma db commands too", () => {
    const actualRun = runPrismaCli({ args: ["db", "pull"], env: { NODE_ENV: "production", DATABASE_URL: PLAIN_URL } });

    expect(actualRun.status).not.toBe(0);
    expect(actualRun.output).toContain("DATABASE_URL must verify the database certificate");
  });

  it("does not stop prisma generate in production with a dummy plaintext URL (the Docker build)", () => {
    const actualRun = runPrismaCli({
      args: ["generate"],
      env: { NODE_ENV: "production", DATABASE_URL: "postgresql://dummy:dummy@localhost:5432/dummy" },
    });

    expect(actualRun.output).toContain("Generated Prisma Client");
    expect(actualRun.status).toBe(0);
  });

  it("does not check outside production (the CI step sets NODE_ENV=test): the command reaches the connection", () => {
    const actualRun = runPrismaCli({ args: ["migrate", "status"], env: { NODE_ENV: "test", DATABASE_URL: PLAIN_URL } });

    expect(actualRun.output).not.toContain("must verify the database certificate");
    expect(actualRun.output).toMatch(/P1001|Can't reach/);
  });
  // Fails closed (the Reviewer's SHOULD on #342, the Orchestrator's option a): only development and test may skip the check.
  it.each([
    ["NODE_ENV unset", {}],
    ["NODE_ENV=staging", { NODE_ENV: "staging" }],
    ["NODE_ENV=production", { NODE_ENV: "production" }],
    ["NODE_ENV=Production (any other value)", { NODE_ENV: "Production" }],
  ])("refuses an unverified URL with %s", (_case, inputEnv: Record<string, string>) => {
    const actualRun = runPrismaCli({ args: ["migrate", "status"], env: { ...inputEnv, DATABASE_URL: PLAIN_URL } });

    expect(actualRun.status).not.toBe(0);
    expect(actualRun.output).toContain("DATABASE_URL must verify the database certificate");
    expect(actualRun.output).not.toMatch(/P1001|Can't reach/);
  });

  it.each(["development", "test"])("lets NODE_ENV=%s reach the connection with an unverified URL (local databases)", (inputNodeEnv) => {
    const actualRun = runPrismaCli({ args: ["migrate", "status"], env: { NODE_ENV: inputNodeEnv, DATABASE_URL: PLAIN_URL } });

    expect(actualRun.output).not.toContain("must verify the database certificate");
    expect(actualRun.output).toMatch(/P1001|Can't reach/);
  });
});
