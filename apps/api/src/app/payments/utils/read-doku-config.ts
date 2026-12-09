import { DOKU_DEFAULT_NOTIFICATION_PATH } from "../config/doku-default-notification-path";
import { DokuEnvDto } from "../dto/doku-env.dto";
import type { DokuConfig } from "../types/doku-config";

/**
 * The DOKU adapter's configuration from the environment (RNX-401), validated: called at boot (resolvePaymentProviderName)
 * and by the factory. A missing, blank or invalid variable throws an error that names the variable, never its value.
 * An empty DOKU_NOTIFICATION_PATH means the default.
 */
export function readDokuConfig(env: NodeJS.ProcessEnv): DokuConfig {
  const input: Record<keyof DokuEnvDto, string | undefined> = {
    DOKU_CLIENT_ID: env.DOKU_CLIENT_ID,
    DOKU_SECRET_KEY: env.DOKU_SECRET_KEY,
    DOKU_BASE_URL: env.DOKU_BASE_URL,
    DOKU_RETURN_BASE_URL: env.DOKU_RETURN_BASE_URL,
    DOKU_PAYMENT_METHOD_TYPES: env.DOKU_PAYMENT_METHOD_TYPES,
    DOKU_NOTIFICATION_PATH: env.DOKU_NOTIFICATION_PATH || undefined,
  };
  const parsed = DokuEnvDto.safeParse(input);
  if (!parsed.success) {
    const name = String(parsed.error.issues[0].path[0]) as keyof DokuEnvDto;
    const problem = input[name]?.trim() ? "is not valid (see .env.example)" : "is required and is not set";
    throw new Error(`${name} ${problem} when PAYMENT_PROVIDER=doku`);
  }
  const { DOKU_CLIENT_ID, DOKU_SECRET_KEY, DOKU_BASE_URL, DOKU_RETURN_BASE_URL, DOKU_PAYMENT_METHOD_TYPES, DOKU_NOTIFICATION_PATH } = parsed.data;
  return {
    clientId: DOKU_CLIENT_ID,
    secretKey: DOKU_SECRET_KEY,
    baseUrl: DOKU_BASE_URL,
    returnBaseUrl: DOKU_RETURN_BASE_URL,
    paymentMethodTypes: DOKU_PAYMENT_METHOD_TYPES,
    notificationPath: DOKU_NOTIFICATION_PATH ?? DOKU_DEFAULT_NOTIFICATION_PATH,
  };
}
