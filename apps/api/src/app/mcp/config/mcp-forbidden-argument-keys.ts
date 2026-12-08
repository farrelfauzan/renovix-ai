/** RNX-462: object keys a tool call's arguments must never carry at any depth (prototype pollution of the MCP server). */
export const MCP_FORBIDDEN_ARGUMENT_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
