import "dotenv/config";
import { defineConfig, env } from "prisma/config";
import { assertMigrateUrlVerifiesTls } from "./prisma/assert-migrate-url-verifies-tls";

/** The Prisma CLI's own URL (RNX-435): the schema engine needs different TLS settings than the API's `pg` (see AGENTS.md). */
const databaseUrlVariable = process.env.MIGRATE_DATABASE_URL ? "MIGRATE_DATABASE_URL" : "DATABASE_URL";

assertMigrateUrlVerifiesTls({
  argv: process.argv,
  nodeEnv: process.env.NODE_ENV,
  variableName: databaseUrlVariable,
  url: process.env[databaseUrlVariable],
});

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "npx tsx prisma/seed.ts",
  },
  datasource: {
    url: env(databaseUrlVariable),
  },
});
