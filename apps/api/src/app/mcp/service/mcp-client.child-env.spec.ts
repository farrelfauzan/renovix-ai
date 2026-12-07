import { Logger } from "@nestjs/common";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpClientService, McpServerConfig } from "./mcp-client.service";
import { McpRegistryService } from "./mcp-registry.service";
import { McpService } from "./mcp.service";

// RNX-444: an MCP server's process gets an env built from scratch: the fixed PATH and HOME plus only the stored keys
// in its provider's allowlist (registry envKeys), never the API's own env. The real McpService builds the config from
// the registry and the real McpClientService starts it; only the command is a fake MCP server written to a temp dir:
// it writes its whole process.env as JSON to the file named by its first argument, then answers the MCP initialize
// request so the client's connect completes.
const FAKE_SERVER_SOURCE = `
const { writeFileSync } = require("node:fs");
writeFileSync(process.argv[2], JSON.stringify(process.env));
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\\n")) >= 0) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (message.method !== "initialize") continue;
    const result = { protocolVersion: message.params.protocolVersion, capabilities: {}, serverInfo: { name: "rnx444-fake", version: "1.0.0" } };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
  }
});
process.stdin.on("end", () => process.exit(0));
`;

/** Secret-like vars planted in the API's env for each test (restored after), plus the ones the MCP SDK copies. */
const PLANTED_API_ENV: Record<string, string> = {
  DATABASE_URL: "postgresql://rnx444:rnx444-marker-db-password@db:5432/renovix",
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/v2/credentials/rnx444-marker-task-role",
  LLM_KEY_ENCRYPTION_KEY: "rnx444-marker-llm-key-encryption-key",
  SHELL: "/bin/rnx444-marker-shell",
  USER: "rnx444-marker-user",
  LOGNAME: "rnx444-marker-logname",
  TERM: "rnx444-marker-term",
};
const BRAVE_KEY = "rnx444-marker-brave-key";
const EXPECTED_PATH = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin";
const EXPECTED_HOME = "/tmp";
/** macOS sets this in every process it starts, also one started with an empty env; it never comes from the parent. */
const OS_ADDED_ENV_NAMES = process.platform === "darwin" ? ["__CF_USER_TEXT_ENCODING"] : [];

describe("RNX-444: the env of an MCP server process (real McpClientService, fake MCP server)", () => {
  const client = new McpClientService();
  const mcpService = new McpService({} as never, client, new McpRegistryService());
  let dir: string;
  let fakeServer: string;
  let savedEnv: Record<string, string | undefined>;
  let logLines: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rnx444-child-env-"));
    fakeServer = join(dir, "fake-mcp-server.cjs");
    writeFileSync(fakeServer, FAKE_SERVER_SOURCE);
    savedEnv = Object.fromEntries(Object.keys(PLANTED_API_ENV).map((name) => [name, process.env[name]]));
    Object.assign(process.env, PLANTED_API_ENV);
    logLines = [];
    for (const level of ["log", "warn", "error", "debug"] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logLines.push(args.map(String).join(" "));
      });
    }
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    jest.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The registry's config for `provider` with the stored `env`; only the command runs the fake server. */
  const configFor = (provider: string, env: Record<string, string>): McpServerConfig => {
    const config = mcpService.buildConfigFromProvider(provider, env, "user-1");
    if (!config) throw new Error(`no config for ${provider}`);
    return { ...config, command: process.execPath, args: [fakeServer, join(dir, "child-env.json")] };
  };

  /** Connects with `config` (starting the fake server), closes, and returns the env the child saw (minus the OS's). */
  const spawnAndReadChildEnv = async (config: McpServerConfig): Promise<Record<string, string>> => {
    const connection = await client.connect(config);
    await client.close(connection);
    const childEnv: Record<string, string> = JSON.parse(readFileSync(join(dir, "child-env.json"), "utf8"));
    return Object.fromEntries(Object.entries(childEnv).filter(([name]) => !OS_ADDED_ENV_NAMES.includes(name)));
  };

  it("AC3: the child gets exactly PATH, HOME and the provider's allowed keys, none of the API's env", async () => {
    const inputConfig = configFor("brave-search", { BRAVE_API_KEY: BRAVE_KEY });

    const actualChildEnv = await spawnAndReadChildEnv(inputConfig);

    expect(actualChildEnv).toEqual({ PATH: EXPECTED_PATH, HOME: EXPECTED_HOME, BRAVE_API_KEY: BRAVE_KEY });
    const leaked = Object.values(PLANTED_API_ENV).filter((value) => JSON.stringify(actualChildEnv).includes(value));
    expect(leaked).toEqual([]);
  });

  it("AC4: a stored config holding NODE_OPTIONS and npm_config_registry: neither is passed; the log names them, never their values", async () => {
    const inputStoredEnv = {
      BRAVE_API_KEY: BRAVE_KEY,
      NODE_OPTIONS: "--max-old-space-size=4444",
      npm_config_registry: "https://rnx444-marker-registry.example",
    };

    const actualChildEnv = await spawnAndReadChildEnv(configFor("brave-search", inputStoredEnv));

    expect(actualChildEnv).toEqual({ PATH: EXPECTED_PATH, HOME: EXPECTED_HOME, BRAVE_API_KEY: BRAVE_KEY });
    const droppedLine = logLines.find((line) => line.includes("not passed"));
    expect(droppedLine).toContain("NODE_OPTIONS");
    expect(droppedLine).toContain("npm_config_registry");
    const loggedValues = Object.values(inputStoredEnv).filter((value) => logLines.some((line) => line.includes(value)));
    expect(loggedValues).toEqual([]);
  });
});
