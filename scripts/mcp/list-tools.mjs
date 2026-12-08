// RNX-446 AC1: starts each of the four v1 MCP servers the way McpClientService does (node <bin> from
// <appRoot>/mcp-servers/node_modules, env built from scratch: fixed PATH and HOME plus the provider's keys, the SDK's
// inherited names blanked, Google credential files as prepareGoogleCredentials writes them) and lists their tools.
// Usage: node list-tools.mjs <appRoot>     FAULT_NPX=<provider> starts that one with `npx -y <pkg@version>` instead.
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const appRoot = process.argv[2];
const require = createRequire(join(appRoot, "package.json"));
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport, DEFAULT_INHERITED_ENV_VARS } = require("@modelcontextprotocol/sdk/client/stdio.js");

const NODE_MODULES = join(appRoot, "mcp-servers", "node_modules");
const BASE_ENV = { PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin", HOME: "/tmp" };
const UNSET = Object.fromEntries(DEFAULT_INHERITED_ENV_VARS.map((name) => [name, undefined]));
const GOOGLE = {
  GOOGLE_CLIENT_ID: "rnx446-fake-client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "rnx446-fake-client-secret",
  GOOGLE_REFRESH_TOKEN: "rnx446-fake-refresh-token",
};

/** gcp-oauth.keys.json + tokens.json as prepareGoogleCredentials writes them (fake values, an access token as after a refresh). */
function writeGoogleFiles(isWebFormat) {
  const dir = mkdtempSync(join(tmpdir(), "rnx446-google-"));
  const client = { client_id: GOOGLE.GOOGLE_CLIENT_ID, client_secret: GOOGLE.GOOGLE_CLIENT_SECRET, redirect_uris: ["http://localhost:3000/oauth2callback"] };
  const keys = join(dir, "gcp-oauth.keys.json");
  const tokens = join(dir, "tokens.json");
  writeFileSync(keys, JSON.stringify(isWebFormat ? { web: client } : client), { mode: 0o600 });
  writeFileSync(tokens, JSON.stringify({ access_token: "rnx446-fake-access-token", refresh_token: GOOGLE.GOOGLE_REFRESH_TOKEN, token_type: "Bearer", expiry_date: Date.now() + 3600_000 }), { mode: 0o600 });
  return { keys, tokens };
}

const SERVERS = [
  { name: "google-gmail", pkg: "@gongrzhe/server-gmail-autoauth-mcp", version: "1.1.11", bin: "dist/index.js",
    env: () => { const f = writeGoogleFiles(true); return { ...GOOGLE, GMAIL_OAUTH_PATH: f.keys, GMAIL_CREDENTIALS_PATH: f.tokens }; } },
  { name: "google-calendar", pkg: "@cocal/google-calendar-mcp", version: "2.8.1", bin: "build/index.js",
    env: () => { const f = writeGoogleFiles(false); return { ...GOOGLE, GOOGLE_OAUTH_CREDENTIALS: f.keys, GOOGLE_CALENDAR_MCP_TOKEN_PATH: f.tokens }; } },
  { name: "google-sheets", pkg: "google-sheets-mcp", version: "1.2.2", bin: "dist/main.js",
    env: () => ({ ...GOOGLE, GOOGLE_ACCESS_TOKEN: "rnx446-fake-access-token" }) },
  { name: "brave-search", pkg: "@modelcontextprotocol/server-brave-search", version: "0.6.2", bin: "dist/index.js",
    env: () => ({ BRAVE_API_KEY: "rnx446-fake-brave-key" }) },
];

async function listTools(server) {
  const isFault = process.env.FAULT_NPX === server.name;
  const command = isFault ? "npx" : "node";
  const args = isFault ? ["-y", `${server.pkg}@${server.version}`] : [join(NODE_MODULES, server.pkg, server.bin)];
  const transport = new StdioClientTransport({ command, args, env: { ...UNSET, ...server.env(), ...BASE_ENV }, stderr: "pipe" });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => { stderr += chunk; });
  const client = new Client({ name: "rnx446-offline-check", version: "1.0.0" });
  const timer = setTimeout(() => transport.close(), 90_000);
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    console.log(`${server.name}: ${command} ${args.join(" ")}\n  ${tools.length} tools: ${tools.map((tool) => tool.name).join(", ")}`);
  } catch (err) {
    console.log(`${server.name}: ${command} ${args.join(" ")}\n  FAILED: ${err instanceof Error ? err.message : String(err)}\n  server stderr (last 600 chars): ${stderr.slice(-600).trim()}`);
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => undefined);
  }
}

console.log(`uid=${process.getuid()} node=${process.version} appRoot=${appRoot}`);
try {
  await fetch("https://registry.npmjs.org/", { signal: AbortSignal.timeout(5000) });
  console.log("network: registry.npmjs.org REACHABLE");
} catch (err) {
  console.log(`network: registry.npmjs.org not reachable (${err.cause?.code ?? err.name})`);
}
for (const server of SERVERS) await listTools(server);
