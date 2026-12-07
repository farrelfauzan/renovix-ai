import { randomBytes } from "node:crypto";
import { parseEnv } from "./parse-env";

// RNX-43: the environment is validated once at boot; every refusal names the variable and never its value.
const validEnv = (): NodeJS.ProcessEnv => ({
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
  SMTP_HOST: "smtp.example.test",
  EMAIL_FROM: "no-reply@example.test",
  API_PUBLIC_URL: "https://api.renovix.test",
});

const SECRETS = [
  "JWT_SECRET",
  "BETTER_AUTH_SECRET",
  "IP_HASH_SECRET",
  "MCP_ENCRYPTION_KEY",
  "MCP_OAUTH_STATE_SECRET",
  "LLM_KEY_ENCRYPTION_KEY",
  "API_KEY_HASH_SECRET",
  "ADMIN_JWT_SECRET",
  "ADMIN_TOTP_ENCRYPTION_KEY",
];

const messageOf = (env: NodeJS.ProcessEnv): string => {
  try {
    parseEnv(env);
  } catch (err) {
    return (err as Error).message;
  }
  return "";
};

describe("parseEnv", () => {
  it("control: nine valid secrets and no OPENROUTER_API_KEY start (AC3)", () => {
    const inputEnv = validEnv();
    expect(inputEnv.OPENROUTER_API_KEY).toBeUndefined();
    expect(() => parseEnv(inputEnv)).not.toThrow();
  });

  it.each(SECRETS)("AC1: refuses %s missing, and names it", (name) => {
    const inputEnv = validEnv();
    const secretValue = inputEnv[name] as string;
    delete inputEnv[name];
    const actualMessage = messageOf(inputEnv);
    expect(actualMessage).toContain(name);
    expect(actualMessage).not.toContain(secretValue);
  });

  it.each(SECRETS)("AC1: refuses %s empty, and names it", (name) => {
    const actualMessage = messageOf({ ...validEnv(), [name]: "" });
    expect(actualMessage).toContain(`${name} is required`);
  });

  it.each(SECRETS)("AC2: refuses %s with a leading space, and prints no value", (name) => {
    const inputEnv = validEnv();
    const inputValue = ` ${inputEnv[name]}`;
    const actualMessage = messageOf({ ...inputEnv, [name]: inputValue });
    expect(actualMessage).toContain(`${name} must not have leading or trailing whitespace`);
    expect(actualMessage).not.toContain(inputValue.trim());
  });

  it.each(SECRETS)("AC2: refuses %s with a trailing newline, and prints no value", (name) => {
    const inputEnv = validEnv();
    const inputValue = `${inputEnv[name]}\n`;
    const actualMessage = messageOf({ ...inputEnv, [name]: inputValue });
    expect(actualMessage).toContain(`${name} must not have leading or trailing whitespace`);
    expect(actualMessage).not.toContain(inputValue.trim());
  });

  it("AC2: refuses whitespace in development too (no trimming)", () => {
    const actualMessage = messageOf({ ...validEnv(), NODE_ENV: "development", MCP_ENCRYPTION_KEY: `${randomBytes(32).toString("hex")}\n` });
    expect(actualMessage).toContain("MCP_ENCRYPTION_KEY");
  });

  it("refuses an ADMIN_TOTP_ENCRYPTION_KEY that is not 32 bytes", () => {
    const actualMessage = messageOf({ ...validEnv(), ADMIN_TOTP_ENCRYPTION_KEY: randomBytes(16).toString("base64") });
    expect(actualMessage).toContain("ADMIN_TOTP_ENCRYPTION_KEY must be 32 bytes");
  });

  it("AC4: starts without S3_ENDPOINT", () => {
    const inputEnv = validEnv();
    expect(inputEnv.S3_ENDPOINT).toBeUndefined();
    expect(() => parseEnv(inputEnv)).not.toThrow();
  });

  it("parses the typed values to their type, empty meaning unset", () => {
    const actualEnv = parseEnv({ ...validEnv(), PORT: "3100", SMTP_SECURE: "true", API_PUBLIC_URL: "https://api.renovix.test", LLM_KEY_VERSION: "" });
    expect(actualEnv).toMatchObject({ PORT: 3100, SMTP_SECURE: true, API_PUBLIC_URL: "https://api.renovix.test" });
    expect(actualEnv.LLM_KEY_VERSION).toBeUndefined();
  });

  it("RNX-430: WHATSAPP_ENABLED parses to a boolean, off unless \"true\"", () => {
    expect(parseEnv({ ...validEnv(), WHATSAPP_ENABLED: "true" }).WHATSAPP_ENABLED).toBe(true);
    expect(parseEnv({ ...validEnv(), WHATSAPP_ENABLED: "false" }).WHATSAPP_ENABLED).toBe(false);
    expect(parseEnv(validEnv()).WHATSAPP_ENABLED).toBe(false);
  });

  it.each([
    ["PORT", "not-a-number"],
    ["SMTP_PORT", "0"],
    ["ANON_DAILY_IP_CAP", "12.5"],
    ["SMTP_SECURE", "yes"],
    ["SCHEDULERS_ENABLED", "yes"],
    ["API_PUBLIC_URL", "not a url"],
    ["S3_ENDPOINT", "localhost-without-scheme"],
    ["WHATSAPP_ENABLED", "yes"],
  ])("AC5: refuses a malformed %s, naming it and not its value", (name, inputValue) => {
    const actualMessage = messageOf({ ...validEnv(), [name]: inputValue });
    expect(actualMessage).toContain(`${name} must be`);
    expect(actualMessage).not.toContain(inputValue);
  });

  // RNX-403: AC3 and AC5, the S3 static key is a pair; the error names the missing variable and never a value.
  it.each([
    ["S3_ACCESS_KEY_ID", "AKIAFAKEONLYKEYID", "S3_SECRET_ACCESS_KEY"],
    ["S3_SECRET_ACCESS_KEY", "fake-secret-only-value", "S3_ACCESS_KEY_ID"],
  ])("RNX-403 AC3: refuses %s set alone, naming %s and not the value", (setName, inputValue, missingName) => {
    const actualMessage = messageOf({ ...validEnv(), [setName]: inputValue });
    expect(actualMessage).toContain(`${missingName} must be set`);
    expect(actualMessage).not.toContain(inputValue);
  });

  it("RNX-403: starts with both S3 keys, with neither, and with both empty", () => {
    expect(() => parseEnv({ ...validEnv(), S3_ACCESS_KEY_ID: "AKIAFAKE", S3_SECRET_ACCESS_KEY: "fake-secret" })).not.toThrow();
    expect(() => parseEnv(validEnv())).not.toThrow();
    expect(() => parseEnv({ ...validEnv(), S3_ACCESS_KEY_ID: "", S3_SECRET_ACCESS_KEY: "" })).not.toThrow();
  });

  it("RNX-445 AC4: production refuses API_PUBLIC_URL unset or empty, and names it", () => {
    const { API_PUBLIC_URL: _omitted, ...inputEnv } = validEnv();
    expect(messageOf(inputEnv)).toContain("API_PUBLIC_URL is required");
    expect(messageOf({ ...inputEnv, API_PUBLIC_URL: "" })).toContain("API_PUBLIC_URL is required");
  });

  it("RNX-445 AC4: with API_PUBLIC_URL set, production starts", () => {
    expect(() => parseEnv(validEnv())).not.toThrow();
  });

  it.each(["development", "test"])("RNX-445 AC4: %s starts without API_PUBLIC_URL", (inputNodeEnv) => {
    const { API_PUBLIC_URL: _omitted, ...inputEnv } = validEnv();
    expect(() => parseEnv({ ...inputEnv, NODE_ENV: inputNodeEnv })).not.toThrow();
  });

  it("RNX-445: production refuses ALLOW_PRIVATE_PROVIDER_URLS=true, naming it", () => {
    expect(messageOf({ ...validEnv(), ALLOW_PRIVATE_PROVIDER_URLS: "true" })).toContain("ALLOW_PRIVATE_PROVIDER_URLS must not be set");
  });

  it("RNX-445: production starts with ALLOW_PRIVATE_PROVIDER_URLS false or empty; development accepts true", () => {
    expect(() => parseEnv({ ...validEnv(), ALLOW_PRIVATE_PROVIDER_URLS: "false" })).not.toThrow();
    expect(() => parseEnv({ ...validEnv(), ALLOW_PRIVATE_PROVIDER_URLS: "" })).not.toThrow();
    expect(parseEnv({ ...validEnv(), NODE_ENV: "development", ALLOW_PRIVATE_PROVIDER_URLS: "true" }).ALLOW_PRIVATE_PROVIDER_URLS).toBe(true);
  });

  it("RNX-445: refuses a malformed ALLOW_PRIVATE_PROVIDER_URLS in development", () => {
    expect(messageOf({ ...validEnv(), NODE_ENV: "development", ALLOW_PRIVATE_PROVIDER_URLS: "yes" })).toContain("ALLOW_PRIVATE_PROVIDER_URLS must be");
  });

  it.each(["SMTP_HOST", "EMAIL_FROM"])("RNX-402: production refuses %s unset, and names it", (name) => {
    const inputEnv = validEnv();
    const inputValue = inputEnv[name] as string;
    delete inputEnv[name];
    const actualMessage = messageOf(inputEnv);
    expect(actualMessage).toContain(`${name} is required and is not set`);
    expect(actualMessage).not.toContain(inputValue);
  });

  it.each(["SMTP_HOST", "EMAIL_FROM"])("RNX-402: production refuses %s empty, and names it", (name) => {
    const actualMessage = messageOf({ ...validEnv(), [name]: "" });
    expect(actualMessage).toContain(`${name} is required and is not set`);
  });

  it.each(["SMTP_HOST", "EMAIL_FROM"])("RNX-402: development and test start without %s", (name) => {
    const inputEnv = validEnv();
    delete inputEnv[name];
    expect(() => parseEnv({ ...inputEnv, NODE_ENV: "development" })).not.toThrow();
    expect(() => parseEnv({ ...inputEnv, NODE_ENV: "test" })).not.toThrow();
  });

  it("RNX-402: production with SMTP_HOST and EMAIL_FROM set starts", () => {
    expect(() => parseEnv(validEnv())).not.toThrow();
  });

  it.each([
    ["unset", undefined, true],
    ["empty", "", true],
    ["true", "true", true],
    ["false", "false", false],
  ])("RNX-406: SCHEDULERS_ENABLED %s parses to %s", (_label, inputValue, expectedEnabled) => {
    const inputEnv = validEnv();
    if (inputValue !== undefined) inputEnv.SCHEDULERS_ENABLED = inputValue;
    expect(parseEnv(inputEnv).SCHEDULERS_ENABLED).toBe(expectedEnabled);
  });
});
