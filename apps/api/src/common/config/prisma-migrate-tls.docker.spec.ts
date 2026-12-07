import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPrismaCli } from "../../../test/run-prisma-cli";

// RNX-435 AC1 and AC2 against a real TLS-only Postgres. Needs Docker and about a minute, so it runs only with
// RUN_PRISMA_TLS_TEST=1 (docs/testing.md). Every certificate is generated here into a temp dir; nothing is committed.
const runIf = process.env.RUN_PRISMA_TLS_TEST === "1" ? describe : describe.skip;
const CONTAINER = "rx435-tls-pg";
const PORT = process.env.RX435_TLS_PG_PORT ?? "55440";
const IMAGE = "pgvector/pgvector:pg16";
const STRICT = "sslmode=require&sslaccept=strict";
const CERTIFICATE_ERROR = /P1011: Error opening a TLS connection: .*(certificate was not trusted|certificate verify failed)/s;
const NOT_A_CERTIFICATE_ERROR = /no pg_hba\.conf entry|no encryption|TLS required|SSL required|authentication failed/i;
/** The first hba line a plaintext client would need; there is none, every line is hostssl. */
const HBA = "hostssl all all all scram-sha-256\n";
const HBA_SCRIPT = `#!/bin/bash\npsql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "ALTER SYSTEM SET hba_file = '/tls/pg_hba.conf'"\n`;

let directory: string;

/** Runs openssl in the temp dir. */
const openssl = (...args: string[]): void => {
  execFileSync("openssl", args, { cwd: directory, stdio: "pipe" });
};

/** A self-signed CA, as `<name>-ca.pem` and `<name>-ca.key`. */
const createCa = (name: string): void =>
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}-ca.key`, "-out", `${name}-ca.pem`, "-days", "2", "-subj", `/CN=rx435 ${name} CA`);

/** A server certificate for localhost signed by the "good" CA (serverAuth key usage: macOS refuses it without). */
const createServerCertificate = (): void => {
  writeFileSync(join(directory, "san.cnf"), "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\n");
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=localhost");
  openssl("x509", "-req", "-in", "server.csr", "-CA", "good-ca.pem", "-CAkey", "good-ca.key", "-CAcreateserial", "-out", "server.crt", "-days", "2", "-extfile", "san.cnf");
};

/** The container's own TLS-only Postgres, on the host port; waits for the final server (the init one has no TCP). */
const startPostgres = (): void => {
  execFileSync("docker", ["rm", "-f", CONTAINER], { stdio: "pipe" });
  const start = "mkdir -p /tls && cp /src/server.crt /src/server.key /src/pg_hba.conf /tls/ && chown -R postgres /tls && chmod 600 /tls/server.key && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tls/server.crt -c ssl_key_file=/tls/server.key";
  execFileSync("docker", ["run", "-d", "--name", CONTAINER, "-p", `127.0.0.1:${PORT}:5432`, "-e", "POSTGRES_USER=rx", "-e", "POSTGRES_PASSWORD=rx435pw", "-e", "POSTGRES_DB=rx435",
    "-v", `${directory}:/src:ro`, "-v", `${join(directory, "10-hba.sh")}:/docker-entrypoint-initdb.d/10-hba.sh:ro`, "--entrypoint", "bash", IMAGE, "-c", start], { stdio: "pipe" });
  for (let i = 0; i < 60; i++) {
    const logs = spawnSync("docker", ["logs", CONTAINER], { encoding: "utf8" });
    if (`${logs.stdout}${logs.stderr}`.includes("listening on IPv4 address")) return;
    execFileSync("sleep", ["1"]);
  }
  throw new Error("The TLS-only Postgres did not start");
};

/** The CLI's URL for this database with the given extra query string. */
const urlWith = (query: string): string => `postgresql://rx:rx435pw@localhost:${PORT}/rx435?${query}`;

/** `prisma <command>` with MIGRATE_DATABASE_URL set to `url`; DATABASE_URL is a dead address, proving it is not used. */
const runMigrate = (command: string, url: string, nodeEnv = "test") =>
  runPrismaCli({ args: ["migrate", command], env: { NODE_ENV: nodeEnv, DATABASE_URL: "postgresql://nobody:nobody@127.0.0.1:1/none", MIGRATE_DATABASE_URL: url } });

runIf("RNX-435 AC1 and AC2: prisma migrate against a TLS-only Postgres", () => {
  let wrongCa: string;
  let rightCa: string;

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "rx435-"));
    createCa("good");
    createCa("bad");
    createServerCertificate();
    writeFileSync(join(directory, "pg_hba.conf"), HBA);
    writeFileSync(join(directory, "10-hba.sh"), HBA_SCRIPT, { mode: 0o755 });
    wrongCa = join(directory, "bad-ca.pem");
    rightCa = join(directory, "good-ca.pem");
    startPostgres();
  }, 180_000);

  afterAll(() => {
    execFileSync("docker", ["rm", "-f", CONTAINER], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(["status", "deploy"])("AC1: prisma migrate %s with the wrong CA fails with a certificate error", (command) => {
    const actualRun = runMigrate(command, urlWith(`${STRICT}&sslcert=${encodeURIComponent(wrongCa)}`));

    expect(actualRun.status).not.toBe(0);
    expect(actualRun.output).toMatch(CERTIFICATE_ERROR);
    expect(actualRun.output).not.toMatch(NOT_A_CERTIFICATE_ERROR);
  }, 120_000);

  it("AC2: prisma migrate deploy with the right CA applies the migrations, and status then says up to date", () => {
    const actualDeploy = runMigrate("deploy", urlWith(`${STRICT}&sslcert=${encodeURIComponent(rightCa)}`));
    const actualStatus = runMigrate("status", urlWith(`${STRICT}&sslcert=${encodeURIComponent(rightCa)}`));

    expect(actualDeploy.status).toBe(0);
    expect(actualDeploy.output).toMatch(/migrations? have been successfully applied|applied/);
    expect(actualStatus.status).toBe(0);
    expect(actualStatus.output).toContain("Database schema is up to date");
  }, 180_000);

  it("AC2: production mode accepts the strict URL (the check lets a verifying URL through)", () => {
    const actualRun = runMigrate("status", urlWith(`${STRICT}&sslcert=${encodeURIComponent(rightCa)}`), "production");

    expect(actualRun.status).toBe(0);
    expect(actualRun.output).toContain("Database schema is up to date");
  }, 120_000);
});
