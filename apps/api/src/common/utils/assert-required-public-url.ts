import { isRelaxedMode } from "./is-relaxed-mode";

/**
 * RNX-445: outside development and test, refuses to start when API_PUBLIC_URL is missing or empty, so the links of
 * auth and email never follow a request's Host header. The error names the variable. Runs inside `parseEnv`.
 */
export function assertRequiredPublicUrl(env: NodeJS.ProcessEnv): void {
  if (isRelaxedMode(env)) return;
  if (!env.API_PUBLIC_URL?.trim()) throw new Error("API_PUBLIC_URL is required and is not set");
}
