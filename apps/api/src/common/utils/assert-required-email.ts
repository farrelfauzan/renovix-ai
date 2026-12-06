import { isRelaxedMode } from "./is-relaxed-mode";

/** Variables the email sender needs before it can send in production (RNX-402). */
const REQUIRED_EMAIL_VARIABLES: readonly string[] = ["SMTP_HOST", "EMAIL_FROM"];

/**
 * RNX-402: outside development and test, refuses to start when SMTP_HOST or EMAIL_FROM is missing or empty, so the
 * sender never falls back to a hard-coded host or address. Errors name the variable and never its value.
 * Runs inside `parseEnv`, next to the required-secret checks.
 */
export function assertRequiredEmail(env: NodeJS.ProcessEnv): void {
  if (isRelaxedMode(env)) return;
  const missingNames = REQUIRED_EMAIL_VARIABLES.filter((name) => !env[name]?.trim());
  if (missingNames.length) {
    throw new Error(missingNames.map((name) => `${name} is required and is not set`).join("; "));
  }
}
