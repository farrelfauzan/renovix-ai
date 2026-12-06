import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaService } from "./prisma.service";

/** The real adapter, wrapped to record the config PrismaService gives it; building it opens no connection. */
jest.mock("@prisma/adapter-pg", () => {
  const actual = jest.requireActual("@prisma/adapter-pg");
  return { PrismaPg: jest.fn((config: unknown) => new actual.PrismaPg(config)) };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ConnectionParameters = require("pg/lib/connection-parameters") as new (config: unknown) => ResolvedParameters;

/** The part of pg's resolved connection parameters these tests read. */
type ResolvedParameters = {
  ssl: false | true | { ca?: string; rejectUnauthorized?: boolean; checkServerIdentity?: unknown };
};

const CA_PEM = "-----BEGIN CERTIFICATE-----\nthrowaway\n-----END CERTIFICATE-----\n";
const BASE_URL = "postgresql://renovix:secret@db.example.internal:5432/renovix";

/** The SSL settings pg resolves from the config PrismaService hands to the adapter, for this DATABASE_URL. */
function resolveSsl(databaseUrl: string): ResolvedParameters["ssl"] {
  process.env.DATABASE_URL = databaseUrl;
  PrismaService.create();
  const [config] = (PrismaPg as unknown as jest.Mock).mock.calls.at(-1) as [unknown];
  return new ConnectionParameters(config).ssl;
}

describe("PrismaService database TLS (RNX-404)", () => {
  const originalUrl = process.env.DATABASE_URL;
  let caDirectory: string;
  let caPath: string;

  beforeAll(() => {
    caDirectory = mkdtempSync(join(tmpdir(), "rnx404-"));
    caPath = join(caDirectory, "rds-ca.pem");
    writeFileSync(caPath, CA_PEM);
  });

  afterAll(() => {
    rmSync(caDirectory, { recursive: true, force: true });
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
  });

  it("verifies the server certificate and name with the given CA for sslmode=verify-full", () => {
    const actualSsl = resolveSsl(`${BASE_URL}?sslmode=verify-full&sslrootcert=${encodeURIComponent(caPath)}`);
    expect(actualSsl).toEqual({ ca: CA_PEM });
    expect(actualSsl).not.toMatchObject({ rejectUnauthorized: false });
    expect(actualSsl).not.toHaveProperty("checkServerIdentity");
  });

  it("uses no TLS for sslmode=disable and for a URL without sslmode (local dev)", () => {
    expect(resolveSsl(`${BASE_URL}?sslmode=disable`)).toBe(false);
    expect(resolveSsl(BASE_URL)).toBe(false);
  });
});
