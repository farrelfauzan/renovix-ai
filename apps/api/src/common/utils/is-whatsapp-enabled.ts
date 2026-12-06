import { envSchema } from "../config/env.schema";

/**
 * RNX-430: whether WhatsApp (GoWA) is switched on: `WHATSAPP_ENABLED` parsed by the env schema, so unset, empty or
 * "false" is off. Read on every call, from `process.env` by default (`parseEnv` already refused an invalid value at boot).
 */
export function isWhatsappEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return envSchema.shape.WHATSAPP_ENABLED.parse(env.WHATSAPP_ENABLED);
}
