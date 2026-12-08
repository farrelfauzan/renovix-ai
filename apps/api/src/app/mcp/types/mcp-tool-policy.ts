/**
 * RNX-452: what agents may use of one MCP provider's server. `tools` is an allowlist: only these names are offered to a
 * model and only these are called. `emptyArguments` names, per tool, the argument fields a call must leave empty
 * (absent, null, "" or []); a call that fills one is refused before it reaches the server.
 */
export type McpToolPolicy = {
  readonly tools: readonly string[];
  readonly emptyArguments: ReadonlyMap<string, readonly string[]>;
};
