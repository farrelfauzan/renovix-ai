import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "dotenv";
import { envSchema } from "./env.schema";
import { parseEnv } from "../utils/parse-env";
import { isWhatsappEnabled } from "../utils/is-whatsapp-enabled";

// RNX-430 AC3: WhatsApp cannot be on silently. The schema keeps it off when WHATSAPP_ENABLED is unset, the production
// compose file never turns it on (nor passes a host value through), and .env.example documents it as "false".
const REPO_ROOT = join(__dirname, "../../../../..");
const COMPOSE_PROD = join(REPO_ROOT, "docker-compose.prod.yml");
const ENV_EXAMPLE = join(REPO_ROOT, ".env.example");

/** The nine required secrets with production-strength made-up values, and no WHATSAPP_ENABLED. */
const productionEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  JWT_SECRET: randomBytes(48).toString("base64"),
  BETTER_AUTH_SECRET: randomBytes(48).toString("base64"),
  IP_HASH_SECRET: randomBytes(48).toString("base64"),
  MCP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  MCP_OAUTH_STATE_SECRET: randomBytes(48).toString("base64"),
  LLM_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  API_KEY_HASH_SECRET: randomBytes(48).toString("base64"),
  ADMIN_JWT_SECRET: randomBytes(48).toString("base64"),
  ADMIN_TOTP_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  SMTP_HOST: "smtp.test.invalid",
  EMAIL_FROM: "no-reply@test.invalid",
  API_PUBLIC_URL: "https://api.renovix.test",
});

/** Every non-comment line of the compose file that names WHATSAPP_ENABLED. */
const composeLinesNaming = (source: string): string[] =>
  source.split("\n").filter((line) => !line.trim().startsWith("#") && line.includes("WHATSAPP_ENABLED"));

describe("RNX-430 AC3: WhatsApp stays off in the production config", () => {
  it("the env schema's default is off: unset and empty parse to false", () => {
    expect(envSchema.shape.WHATSAPP_ENABLED.parse(undefined)).toBe(false);
    expect(envSchema.shape.WHATSAPP_ENABLED.parse("")).toBe(false);
  });

  it("a production environment without WHATSAPP_ENABLED starts with WhatsApp off", () => {
    const actualEnv = parseEnv(productionEnv());

    expect(actualEnv.WHATSAPP_ENABLED).toBe(false);
    expect(isWhatsappEnabled(productionEnv())).toBe(false);
  });

  it("docker-compose.prod.yml never sets WHATSAPP_ENABLED to anything but false (no true, no default, no pass-through)", () => {
    const actualLines = composeLinesNaming(readFileSync(COMPOSE_PROD, "utf8"));

    const actualNotFalse = actualLines.filter((line) => !/^\s*-?\s*WHATSAPP_ENABLED\s*[:=]\s*["']?false["']?\s*$/.test(line));

    expect(actualNotFalse).toEqual([]);
  });

  it(".env.example documents WHATSAPP_ENABLED as false", () => {
    const actualExample = parse(readFileSync(ENV_EXAMPLE));

    expect(actualExample.WHATSAPP_ENABLED).toBe("false");
  });
});
