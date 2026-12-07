import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, normalize, resolve } from "node:path";
import { McpPackageInfo, McpRegistryService } from "./mcp-registry.service";
import { McpService } from "./mcp.service";

// RNX-444: every MCP server starts from a pinned package spec (name@x.y.z, also for a scoped @scope/name), read from
// the registry by all three spawn paths: McpRegistryService.getCommand, McpService.testConnection (POST
// /mcp/servers/:id/test) and McpService.buildConfigFromProvider (agent runs). A bare name (`npx -y name` runs
// whatever version is latest) fails here. GitHub, Linear, Notion and Slack have no package (Notion and Linear are not
// published, GitHub and Slack are off in v1, D584): their entries stay so stored credentials resolve, never started.
const PINNED_SPEC = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/;
const UNAVAILABLE = ["github", "linear", "notion", "slack"];
// RNX-446: a server starts as `node <bin>` from the repo's mcp-servers install (`cd mcp-servers && bun install
// --frozen-lockfile`), never with npx: the expected path is built here from the spec's own location.
const MCP_NODE_MODULES = resolve(__dirname, "../../../../../../mcp-servers/node_modules");

const registry = new McpRegistryService();
const ENTRIES = Object.entries(registry.getAllPackages());
const AVAILABLE_ENTRIES = ENTRIES.filter(([name]) => !UNAVAILABLE.includes(name));

/** The package name of a pinned spec (the part before the version's "@"). */
const packageNameOf = (spec: string): string => spec.slice(0, spec.lastIndexOf("@"));

/** The command a startable entry must have: node with the absolute path of its bin in the mcp-servers install. */
const expectedCommandFor = (info: McpPackageInfo): { command: string; args: string[] } => ({
  command: "node",
  args: [resolve(MCP_NODE_MODULES, packageNameOf(info.package as string), info.bin as string)],
});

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

  it("exactly GitHub, Linear, Notion and Slack have no package and no bin", () => {
    const actualUnavailable = ENTRIES.filter(([, info]) => info.package === null).map(([name]) => name).sort();
    const actualWithoutBin = ENTRIES.filter(([, info]) => info.bin === null).map(([name]) => name).sort();

    expect(actualUnavailable).toEqual(UNAVAILABLE);
    expect(actualWithoutBin).toEqual(UNAVAILABLE);
  });

  it.each(AVAILABLE_ENTRIES)("%s: the registry entry uses a pinned spec; getCommand starts node with the bin of that install, no npx", (name, info) => {
    const actualCommand = registry.getCommand(name);

    expect(info.package).toMatch(PINNED_SPEC);
    expect(actualCommand).toEqual(expectedCommandFor(info));
    expect(actualCommand?.command).not.toBe("npx");
    expect(actualCommand?.args).not.toContain("-y");
    expect(isAbsolute(actualCommand?.args[0] ?? "")).toBe(true);
    expect(actualCommand?.args[0].startsWith(resolve(MCP_NODE_MODULES, packageNameOf(info.package as string)) + "/")).toBe(true);
  });

  it.each(AVAILABLE_ENTRIES)("RNX-446 %s: the bin file exists, and its package.json has the pinned version and that bin", (name, info) => {
    const [binPath] = expectedCommandFor(info).args;
    const packageJsonPath = resolve(MCP_NODE_MODULES, packageNameOf(info.package as string), "package.json");

    const actualManifest = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { name: string; version: string; bin: string | Record<string, string> };

    expect(existsSync(binPath)).toBe(true);
    expect(`${actualManifest.name}@${actualManifest.version}`).toBe(info.package);
    const declaredBins = typeof actualManifest.bin === "string" ? [actualManifest.bin] : Object.values(actualManifest.bin);
    expect(declaredBins.map((bin) => normalize(bin))).toContain(normalize(info.bin as string));
  });

  it.each(AVAILABLE_ENTRIES)("%s: buildConfigFromProvider starts the pinned spec with the entry's envKeys as allowlist", (name, info) => {
    const { service } = serviceFor(name);

    const actualConfig = service.buildConfigFromProvider(name, {}, "user-1");

    expect(actualConfig).toMatchObject({ ...expectedCommandFor(info), allowedEnvKeys: info.envKeys });
  });

  it.each(AVAILABLE_ENTRIES)("%s: testConnection starts the pinned spec with the entry's envKeys as allowlist", async (name, info) => {
    const { service, mcpClient } = serviceFor(name);

    await service.testConnection("user-1", "cred-1");

    expect(mcpClient.connect).toHaveBeenCalledTimes(1);
    expect(mcpClient.connect).toHaveBeenCalledWith(
      expect.objectContaining({ ...expectedCommandFor(info), allowedEnvKeys: info.envKeys }),
    );
  });

  it.each(AVAILABLE_ENTRIES)("RNX-446 %s: with mcp-servers not installed, getCommand throws naming the package and the install command", (name, info) => {
    const missingDir = resolve(__dirname, "rnx446-not-installed", "mcp-servers");
    let uninstalledRegistry: McpRegistryService | undefined;
    jest.isolateModules(() => {
      jest.doMock("../utils/find-mcp-servers-dir", () => ({ findMcpServersDir: () => missingDir }));
      const isolated = jest.requireActual<typeof import("./mcp-registry.service")>("./mcp-registry.service");
      uninstalledRegistry = new isolated.McpRegistryService();
    });

    const actualCall = () => uninstalledRegistry?.getCommand(name);

    expect(actualCall).toThrow(`MCP server ${info.package} is not installed`);
    expect(actualCall).toThrow("run: cd mcp-servers && bun install --frozen-lockfile");
    jest.dontMock("../utils/find-mcp-servers-dir");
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
