import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as ts from "typescript";
import { McpRegistryService } from "./mcp-registry.service";

// RNX-446 AC3: the api image installs the MCP servers from mcp-servers/bun.lock (frozen), and McpRegistryService starts
// them by the pins in its registry. This spec fails when the two lists differ: a pin the lock resolves to another
// version, a pinned package the lock does not install, or a server in mcp-servers/package.json the registry does not
// start. bun.lock is JSON with trailing commas: it is parsed with TypeScript's JSON parser (allows them), not by text.
const MCP_SERVERS = resolve(__dirname, "../../../../../../mcp-servers");

/** Parses a JSON-with-trailing-commas file (bun.lock) or fails naming the file. */
const readLooseJson = (path: string): unknown => {
  const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(path, "utf8"));
  if (error) throw new Error(`${path}: ${ts.flattenDiagnosticMessageText(error.messageText, "\n")}`);
  return config;
};

const lock = readLooseJson(resolve(MCP_SERVERS, "bun.lock")) as {
  workspaces: Record<string, { dependencies?: Record<string, string> }>;
  packages: Record<string, [string, ...unknown[]]>;
};
const manifest = JSON.parse(readFileSync(resolve(MCP_SERVERS, "package.json"), "utf8")) as { dependencies: Record<string, string> };
const PINS = Object.values(new McpRegistryService().getAllPackages())
  .map((info) => info.package)
  .filter((spec): spec is string => spec !== null);
/** name -> version of each registry pin. */
const PINNED_VERSIONS = Object.fromEntries(PINS.map((spec) => [spec.slice(0, spec.lastIndexOf("@")), spec.slice(spec.lastIndexOf("@") + 1)]));

describe("RNX-446 AC3: the registry pins equal what mcp-servers/bun.lock installs", () => {
  it("mcp-servers/package.json lists exactly the pinned packages, at the pinned versions", () => {
    const actualDependencies = manifest.dependencies;

    expect(actualDependencies).toEqual(PINNED_VERSIONS);
  });

  it("the lock's root dependencies are exactly the pinned packages, at the pinned versions", () => {
    const actualRootDependencies = lock.workspaces[""]?.dependencies;

    expect(actualRootDependencies).toEqual(PINNED_VERSIONS);
  });

  it.each(PINS)("the lock resolves %s to that exact version", (spec) => {
    const actualResolved = lock.packages[spec.slice(0, spec.lastIndexOf("@"))]?.[0];

    expect(actualResolved).toBe(spec);
  });
});
