/** RNX-452: one use of an MCP tool to check against its provider's tool policy: offered (no `args`) or called. */
export type FindMcpToolRefusalInput = {
  readonly provider: string;
  readonly toolName: string;
  readonly args?: unknown;
};
