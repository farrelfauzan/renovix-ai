/** The API's address in development and test when API_PUBLIC_URL is unset (the same default `lib/auth.ts` uses). */
const LOCAL_API_PUBLIC_URL = "http://localhost:3000";

/**
 * RNX-445: the API's public URL for auth requests: API_PUBLIC_URL, without trailing slashes; the fixed local default
 * when unset (production never gets there: `parseEnv` requires it). Never reads the request.
 */
export function resolveApiPublicUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.API_PUBLIC_URL?.trim() || LOCAL_API_PUBLIC_URL).replace(/\/+$/, "");
}
