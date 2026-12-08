// The real better-auth and lib/auth in a spec (RNX-168), for its jest.mock factories. better-auth is ESM-only:
// Jest's CommonJS runtime cannot load it, Node's own require can (require(esm), Node 22.12 and later). A spec
// mocks "better-auth" with `betterAuthWithLimiter()`, "better-auth/adapters/prisma" with `requireNative(...)`
// and lib/auth (which setup-env.ts mocks) with `loadLibAuth(...)`. This file imports nothing of the app: the
// factories run while the app's modules are still loading.

/** A module loaded by Node's own require, not Jest's (whose `require("node:module")` is its own). */
export const requireNative = (id: string): unknown =>
  process.getBuiltinModule("node:module").createRequire(__filename)(id);

/**
 * better-auth with its rate limiter on (by default it is on only in production): production's 3 calls for
 * /sign-in/email and /sign-up/email, but over 60 seconds instead of 10, so a slow run cannot reset a bucket.
 * Every other option is lib/auth's own.
 */
export function betterAuthWithLimiter(): object {
  const actual = requireNative("better-auth") as { betterAuth: (options: object) => unknown };
  const rule = { window: 60, max: 3 };
  return {
    ...actual,
    betterAuth: (options: object) =>
      actual.betterAuth({ ...options, rateLimit: { enabled: true, customRules: { "/sign-in/email": rule, "/sign-up/email": rule } } }),
  };
}

/**
 * The real lib/auth, loaded with CLIENT_IP_HEADER set to `clientIpHeader` (or unset): it reads its environment
 * when it loads, so one spec file covers one value (loading it twice in one file loads the Prisma client
 * twice, which its query engine does not survive). Its verify-email hook (RNX-453) imports better-auth/api and
 * better-auth/crypto, also ESM-only, so both are loaded by Node's own require here.
 */
export function loadLibAuth(clientIpHeader?: string): unknown {
  if (clientIpHeader) process.env.CLIENT_IP_HEADER = clientIpHeader;
  else delete process.env.CLIENT_IP_HEADER;
  process.env.BETTER_AUTH_SECRET = "rnx168-test-better-auth-secret-not-a-real-secret";
  jest.doMock("better-auth/api", () => requireNative("better-auth/api"));
  jest.doMock("better-auth/crypto", () => requireNative("better-auth/crypto"));
  return jest.requireActual("../src/lib/auth");
}

/**
 * The real lib/auth with the allowed-origins variables set (RNX-277): `origins` is written into process.env
 * (CORS_ORIGIN, ADMIN_ORIGIN, ...) before lib/auth loads, and undone afterwards, so its trustedOrigins come
 * from resolveTrustedOrigins (the CORS list) exactly as in production. Assumption: trustedOrigins and the
 * origin-check toggle are resolved at module load time (lib/auth pins advanced.disableOriginCheck: false, so
 * better-auth's test-mode skip never applies), before this helper restores the variables.
 */
export function loadLibAuthWithOrigins(origins: Record<string, string>): unknown {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(origins)) {
    saved[key] = process.env[key];
    process.env[key] = origins[key];
  }
  const loaded = loadLibAuth();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return loaded;
}
