import type { OutboundUrlSettings } from "../types/outbound-url-settings";
import { isRelaxedMode } from "./is-relaxed-mode";

/**
 * RNX-445: the outbound URL settings of an environment. `ALLOW_PRIVATE_PROVIDER_URLS=true` counts only in development
 * and test; in production it is ignored here and refused at boot by `assertPrivateUrlsNotAllowed`.
 */
export function readOutboundUrlSettings(env: NodeJS.ProcessEnv = process.env): OutboundUrlSettings {
  const isProduction = !isRelaxedMode(env);
  return { isProduction, allowPrivate: !isProduction && env.ALLOW_PRIVATE_PROVIDER_URLS === "true" };
}
