import { envSchema } from "../config/env.schema";

/**
 * RNX-406: true when this process runs scheduled jobs (SCHEDULERS_ENABLED, default true), read with the env schema's own
 * entry. A value the schema refuses counts as true here: `parseEnv` refuses it at start-up, naming the variable.
 */
export function areSchedulersEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const result = envSchema.shape.SCHEDULERS_ENABLED.safeParse(env.SCHEDULERS_ENABLED);
  return result.success ? result.data : true;
}
