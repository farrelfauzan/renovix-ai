import type { BuildMcpChildEnvInput } from "../types/build-mcp-child-env-input";
import type { McpChildEnv } from "../types/mcp-child-env";

/**
 * Fixed PATH of every MCP server process: where node and npx live in the api image (node:22-alpine,
 * /usr/local/bin) and on a Homebrew Mac (/opt/homebrew/bin), then the system dirs. Never read from process.env.
 */
const MCP_CHILD_PATH = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin";
/** Fixed HOME of every MCP server process (npx keeps its cache in $HOME/.npm); writable for the image's appuser. */
const MCP_CHILD_HOME = "/tmp";

/**
 * RNX-444: builds an MCP server's env from scratch, never from process.env: the fixed PATH and HOME plus only the
 * stored keys in the provider's allowlist. Every other stored key (e.g. NODE_OPTIONS from a credential stored before
 * the allowlist) is left out and named in `droppedKeys`.
 */
export function buildMcpChildEnv({ env, allowedEnvKeys }: BuildMcpChildEnvInput): McpChildEnv {
  const entries = Object.entries(env);
  const allowed = entries.filter(([key]) => allowedEnvKeys.includes(key));
  const droppedKeys = entries.filter(([key]) => !allowedEnvKeys.includes(key)).map(([key]) => key);
  return {
    env: { ...Object.fromEntries(allowed), PATH: MCP_CHILD_PATH, HOME: MCP_CHILD_HOME },
    droppedKeys,
  };
}
