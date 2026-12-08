import { McpRegistryService } from "../service/mcp-registry.service";
import { MCP_TOOL_POLICIES } from "./mcp-tool-policies";

// RNX-452: every provider the registry can start has a tool policy (allowlist), and Gmail's never lists
// download_attachment. The names were read from each pinned package's tools/list.
const STARTABLE = Object.entries(new McpRegistryService().getAllPackages())
  .filter(([, info]) => info.package !== null)
  .map(([provider]) => provider);

describe("RNX-452: MCP_TOOL_POLICIES", () => {
  it("has a policy for every provider the registry can start, and for no other", () => {
    expect([...MCP_TOOL_POLICIES.keys()].sort()).toEqual([...STARTABLE].sort());
  });

  it("Gmail's allowlist leaves out download_attachment", () => {
    expect(MCP_TOOL_POLICIES.get("google-gmail")?.tools).not.toContain("download_attachment");
  });

  it("Calendar's allowlist leaves out manage-accounts (RNX-463)", () => {
    expect(MCP_TOOL_POLICIES.get("google-calendar")?.tools).not.toContain("manage-accounts");
  });

  it.each([
    ["google-calendar", 12],
    ["google-sheets", 12],
    ["brave-search", 2],
  ])("%s lists its allowed tools (%i) with no argument rule", (provider, expectedCount) => {
    const policy = MCP_TOOL_POLICIES.get(provider);

    expect([policy?.tools.length, policy?.emptyArguments.size]).toEqual([expectedCount, 0]);
  });
});
