import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** RNX-446: the folder the MCP servers are installed in, at the repo root and at /app in the api image. */
const MCP_SERVERS_FOLDER = "mcp-servers";

/**
 * RNX-446: the MCP servers folder: the first `mcp-servers` folder holding a package.json in `startDir` or one of its
 * parents (the api image: /app/dist -> /app/mcp-servers; locally, from the source or the built dist: the repo root's).
 * When none is found, `<startDir>/mcp-servers`, so starting a server fails with its "not installed" error.
 */
export function findMcpServersDir(startDir: string): string {
  for (let dir = startDir; dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, MCP_SERVERS_FOLDER, "package.json"))) return join(dir, MCP_SERVERS_FOLDER);
  }
  return join(startDir, MCP_SERVERS_FOLDER);
}
