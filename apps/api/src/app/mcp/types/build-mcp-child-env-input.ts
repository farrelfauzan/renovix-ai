/** RNX-444: what an MCP server's child env is built from: the stored credential env and its provider's allowlist. */
export type BuildMcpChildEnvInput = {
  readonly env: Readonly<Record<string, string>>;
  readonly allowedEnvKeys: readonly string[];
};
