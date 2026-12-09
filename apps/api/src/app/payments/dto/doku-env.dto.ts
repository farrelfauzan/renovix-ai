import { z } from "zod";
import { DOKU_ALLOWED_BASE_URLS } from "../config/doku-allowed-base-urls";

/** An https origin with no path, query, fragment or credentials (a trailing slash is allowed). */
const HttpsOrigin = z.string().refine((value) => URL.canParse(value) && new URL(value).protocol === "https:" && new URL(value).origin === value.replace(/\/$/, ""));

/**
 * The DOKU environment variables (RNX-401, D548), each validated: the client id and secret key (non-empty), the API
 * base URL (one of DOKU_ALLOWED_BASE_URLS), the portal return base (an https origin), the payment method codes
 * (comma-separated, letters, digits and underscores, at least one) and the optional notification path (an absolute path).
 */
export const DokuEnvDto = z.object({
  DOKU_CLIENT_ID: z.string().trim().min(1),
  DOKU_SECRET_KEY: z.string().trim().min(1),
  DOKU_BASE_URL: z.string().transform((value) => value.replace(/\/$/, "")).refine((value) => DOKU_ALLOWED_BASE_URLS.includes(value)),
  DOKU_RETURN_BASE_URL: HttpsOrigin.transform((value) => value.replace(/\/$/, "")),
  DOKU_PAYMENT_METHOD_TYPES: z
    .string()
    .transform((value) => value.split(",").map((code) => code.trim()))
    .pipe(z.array(z.string().regex(/^[A-Za-z0-9_]+$/)).min(1)),
  DOKU_NOTIFICATION_PATH: z.string().regex(/^\/[A-Za-z0-9/_-]*$/).optional(),
});
export type DokuEnvDto = z.infer<typeof DokuEnvDto>;
