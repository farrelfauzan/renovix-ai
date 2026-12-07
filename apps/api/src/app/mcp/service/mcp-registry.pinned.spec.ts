import { createCipheriv, randomBytes } from "node:crypto";
import { McpRegistryService } from "./mcp-registry.service";
import { McpService } from "./mcp.service";

// RNX-444: every MCP server starts from a pinned package spec (name@x.y.z, also for a scoped @scope/name), read from
// the registry by all three spawn paths: McpRegistryService.getCommand, McpService.testConnection (POST
// /mcp/servers/:id/test) and McpService.buildConfigFromProvider (agent runs). A bare name (`npx -y name` runs
// whatever version is latest) fails here. GitHub, Linear, Notion and Slack have no package (Notion and Linear are not
// published, GitHub and Slack are off in v1, D584): their entries stay so stored credentials resolve, never started.
const PINNED_SPEC = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/;
const UNAVAILABLE = ["github", "linear", "notion", "slack"];

const registry = new McpRegistryService();
const ENTRIES = Object.entries(registry.getAllPackages());
const AVAILABLE_ENTRIES = ENTRIES.filter(([name]) => !UNAVAILABLE.includes(name));

/** Encrypts an env the way the services store it, under the test key (setup-env.ts). */
const encryptStored = (env: Record<string, string>): string => {
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.MCP_ENCRYPTION_KEY as string, "hex"), iv);
  const data = cipher.update(JSON.stringify(env), "utf8", "hex") + cipher.final("hex");
  return `${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${data}`;
};

/** McpService over a one-credential stand-in repository and a stub client that records the configs it is given. */
const serviceFor = (provider: string) => {
  const credentials = {
    findUserCredential: async () => ({ id: "cred-1", provider, envEncrypted: encryptStored({}) }),
    updateCredentialStatus: jest.fn(async () => undefined),
  };
  const mcpClient = {
    connect: jest.fn(async () => ({ serverId: "s", client: { listTools: async () => ({ tools: [] }) }, credentialDir: null })),
    close: jest.fn(async () => undefined),
  };
  return { service: new McpService(credentials as never, mcpClient as never, registry), credentials, mcpClient };
};

describe("RNX-444: MCP server packages are pinned (registry and every spawn path)", () => {
  it.each(["@modelcontextprotocol/server-github", "google-sheets-mcp", "google-sheets-mcp@latest", "@scope/name@^1.2.3", "@scope/name@1"])(
    "the check refuses the unpinned spec %s",
    (inputSpec) => {
      expect(PINNED_SPEC.test(inputSpec)).toBe(false);
    },
  );

  it.each(["@scope/name@1.2.3", "name@0.6.2", "@modelcontextprotocol/server-slack@2025.4.25"])("the check accepts the pinned spec %s", (inputSpec) => {
    expect(PINNED_SPEC.test(inputSpec)).toBe(true);
  });

  it("exactly GitHub, Linear, Notion and Slack have no package", () => {
    const actualUnavailable = ENTRIES.filter(([, info]) => info.package === null).map(([name]) => name).sort();

    expect(actualUnavailable).toEqual(UNAVAILABLE);
  });

  it.each(AVAILABLE_ENTRIES)("%s: the registry entry and getCommand use a pinned spec", (name, info) => {
    const actualCommand = registry.getCommand(name);

    expect(info.package).toMatch(PINNED_SPEC);
    expect(actualCommand).toEqual({ command: "npx", args: ["-y", info.package] });
  });

  it.each(AVAILABLE_ENTRIES)("%s: buildConfigFromProvider starts the pinned spec with the entry's envKeys as allowlist", (name, info) => {
    const { service } = serviceFor(name);

    const actualConfig = service.buildConfigFromProvider(name, {}, "user-1");

    expect(actualConfig).toMatchObject({ command: "npx", args: ["-y", info.package], allowedEnvKeys: info.envKeys });
    expect(actualConfig?.args?.[1]).toMatch(PINNED_SPEC);
  });

  it.each(AVAILABLE_ENTRIES)("%s: testConnection starts the pinned spec with the entry's envKeys as allowlist", async (name, info) => {
    const { service, mcpClient } = serviceFor(name);

    await service.testConnection("user-1", "cred-1");

    expect(mcpClient.connect).toHaveBeenCalledTimes(1);
    expect(mcpClient.connect).toHaveBeenCalledWith(
      expect.objectContaining({ command: "npx", args: ["-y", info.package], allowedEnvKeys: info.envKeys }),
    );
  });

  it.each([
    ["github", "GitHub"],
    ["linear", "Linear"],
    ["notion", "Notion"],
    ["slack", "Slack"],
  ])("%s is never started: no command, no config, testConnection answers not available and connects nothing", async (name, displayName) => {
    const { service, mcpClient, credentials } = serviceFor(name);

    const actualResult = await service.testConnection("user-1", "cred-1");

    expect(registry.getCommand(name)).toBeUndefined();
    expect(service.buildConfigFromProvider(name, {}, "user-1")).toBeNull();
    expect(actualResult).toEqual({ status: "error", error: `${displayName} is not available` });
    expect(mcpClient.connect).not.toHaveBeenCalled();
    expect(credentials.updateCredentialStatus).not.toHaveBeenCalled();
  });
});
