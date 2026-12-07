import { z } from "zod";

/**
 * RNX-444: the `env` of POST /mcp/user/connect for one registry entry: only the entry's `envKeys` (any other key, such
 * as NODE_OPTIONS or PATH, would reach the server's process). Each refused key is named in the 400, never its value.
 */
export function createConnectMcpTokenEnvSchema(envKeys: readonly string[]): z.ZodType<{ env: Record<string, string> }> {
  return z.object({
    env: z.record(z.string(), z.string()).superRefine((env, ctx) => {
      for (const key of Object.keys(env).filter((name) => !envKeys.includes(name))) {
        ctx.addIssue({ code: "custom", message: `Not an env key of this provider: ${key}` });
      }
    }),
  });
}
