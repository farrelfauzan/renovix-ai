import { isRelaxedMode } from "./is-relaxed-mode";

/**
 * RNX-445: refuses to start in production with `ALLOW_PRIVATE_PROVIDER_URLS=true`, the development and test opt-out
 * of the outbound URL guard. The error names the variable and never its value. Runs inside `parseEnv`.
 */
export function assertPrivateUrlsNotAllowed(env: NodeJS.ProcessEnv): void {
  if (isRelaxedMode(env)) return;
  if (env.ALLOW_PRIVATE_PROVIDER_URLS?.trim().toLowerCase() === "true") {
    throw new Error("ALLOW_PRIVATE_PROVIDER_URLS must not be set outside development and test");
  }
}
