/**
 * RNX-444: the env an MCP server's child process gets (fixed PATH and HOME plus the allowed credential keys), and the
 * names of the stored keys that were left out. Never values: `droppedKeys` is logged.
 */
export type McpChildEnv = {
  readonly env: Record<string, string>;
  readonly droppedKeys: readonly string[];
};
