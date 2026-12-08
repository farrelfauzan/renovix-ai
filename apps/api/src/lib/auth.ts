import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import crypto from "crypto";
import { getCookieDomain } from "./cookie-domain";
import { readRequiredSecret } from "../common/utils/read-required-secret";
import { readClientIpHeader } from "../common/utils/client-ip-header";
import { resolveTrustedOrigins } from "../common/utils/resolve-trusted-origins";
import { ensureWeeklyFreeWallet } from "../app/billing/repository/ensure-weekly-free-wallet";
import { ensureDefaultWorkspace } from "../app/workspace/repository/ensure-default-workspace";
import { enqueueEmailChangeVerification } from "../app/email/repository/enqueue-email-change-verification";
import { buildEmailChangeConfirmUrl } from "../app/email/utils/build-email-change-confirm-url";
import { isUserSuspended } from "../app/auth/repository/is-user-suspended";
import { getBetterAuthPrisma } from "../app/prisma/better-auth-prisma";
import { requireVerifyEmailOwnerSession } from "./require-verify-email-owner-session";

const isProduction = process.env.NODE_ENV === "production";
const clientIpHeader = readClientIpHeader();

export const auth = betterAuth({
  baseURL: process.env.API_PUBLIC_URL || "http://localhost:3000",
  database: prismaAdapter(getBetterAuthPrisma(), { provider: "postgresql" }),
  basePath: "/api/auth/better",
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },
  // RNX-78: the only verification mail is the email change's, sent to the NEW address (user.email is the new
  // address here). It is queued as an EmailJob row and sent by EmailScheduler outside the request; the link (it
  // carries the token) is never logged. No mail on sign-up or sign-in (sendOnSignUp and requireEmailVerification off).
  // RNX-345: the link opens the chat's confirm page (APP_BASE_URL), never Better Auth's `url`: opened without a
  // session, Better Auth's verify-email would create a session for the account and complete the change (RNX-453's
  // before hook now refuses that call).
  emailVerification: {
    sendVerificationEmail: async ({ user, token }) => {
      await enqueueEmailChangeVerification(getBetterAuthPrisma(), {
        recipientEmail: user.email,
        verifyUrl: buildEmailChangeConfirmUrl({ token, appBaseUrl: process.env.APP_BASE_URL || undefined }),
      });
    },
  },
  // RNX-78: /send-verification-email would let anyone queue a verification mail to an unverified account's address,
  // and /list-sessions answers with every session's raw token; the chat lists sessions through GET /auth/sessions.
  disabledPaths: ["/send-verification-email", "/list-sessions"],
  // RNX-453: /verify-email stays on but needs the token user's session: without one it signs the mail's holder in.
  hooks: { before: requireVerifyEmailOwnerSession },
  // RNX-78 (Tech Lead, 2026-11-20): /change-email sends our mail to any address the caller types, so it gets 3 per
  // hour per client IP instead of Better Auth's default 3 per 10 seconds. Like every Better Auth limit it applies in
  // production with CLIENT_IP_HEADER set, and is counted per API container (in-memory storage).
  rateLimit: {
    customRules: {
      "/change-email": { window: 60 * 60, max: 3 },
    },
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || "",
      enabled: !!(
        process.env.GOOGLE_OAUTH_CLIENT_ID &&
        process.env.GOOGLE_OAUTH_CLIENT_SECRET
      ),
    },
    github: {
      clientId: process.env.GITHUB_OAUTH_CLIENT_ID || "",
      clientSecret: process.env.GITHUB_OAUTH_CLIENT_SECRET || "",
      enabled: !!(
        process.env.GITHUB_OAUTH_CLIENT_ID &&
        process.env.GITHUB_OAUTH_CLIENT_SECRET
      ),
    },
  },
  session: {
    expiresIn: 7 * 24 * 60 * 60, // 7 days
    updateAge: 24 * 60 * 60, // Refresh session if older than 1 day
    // RNX-379: no session cookie cache. With it on, Better Auth's own endpoints (get-session, update-user,
    // change-password, revoke-session...) trusted the signed session_data cookie for up to its maxAge, so a revoked
    // or suspended session kept working there. Off, every call reads the session row (one database read per call).
    // Explicitly false rather than removed: Better Auth turns the cache on by default when there is no database.
    cookieCache: {
      enabled: false,
    },
  },
  advanced: {
    // RNX-277: never let better-auth disable its origin check. better-auth's default turns the check off under
    // NODE_ENV=test (skipOriginCheck: isTest(), @better-auth/core create-context), which would also disable it in
    // our test runs (nx's executor sets NODE_ENV=test, CI included) — the one place the check is hard to see.
    // Explicitly false keeps the origin check on in every mode; production already ran with it on.
    disableOriginCheck: false,
    // RNX-168 (D48, D148): the client IP for better-auth's rate limiter and the session's ipAddress is
    // CLIENT_IP_HEADER only, never X-Forwarded-For. Without it no IP is tracked: better-auth's limiter
    // then skips its checks and the Nest throttler (RX-155) limits /api/auth/better/* per socket address.
    ipAddress: clientIpHeader
      ? { ipAddressHeaders: [clientIpHeader] }
      : { disableIpTracking: true },
    database: {
      generateId: () => crypto.randomUUID(),
    },
    crossSubDomainCookies: {
      enabled: isProduction,
      domain: getCookieDomain(),
    },
    defaultCookieAttributes: {
      secure: isProduction,
      sameSite: isProduction ? "none" : "lax",
    },
  },
  secret: readRequiredSecret(process.env, "BETTER_AUTH_SECRET"),
  // RNX-277: the same allowed-origins list as CORS and UserOriginGuard (resolveCorsOrigins: CORS_ORIGIN +
  // ADMIN_ORIGIN, required outside development and test), never a localhost fallback. Development and test with
  // CORS_ORIGIN unset trust the local origins (localhost:3000/4200/4201 and API_PUBLIC_URL's origin).
  trustedOrigins: resolveTrustedOrigins(process.env),
  // Every new account gets its default workspace (RNX-117) and its weekly_free wallet (RNX-58a): social and email
  // sign-up both create the user here. Better Auth runs `after` hooks once the user's transaction has committed.
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await ensureDefaultWorkspace(getBetterAuthPrisma(), user.id);
          await ensureWeeklyFreeWallet(getBetterAuthPrisma(), user.id);
        },
      },
    },
    // RNX-100 (D427): no new session for a suspended user, whatever the sign-in method. Email sign-in then answers
    // Better Auth's own 401 FAILED_TO_CREATE_SESSION ("Failed to create session", after the password check); SSO
    // redirects to its error URL with error=unable_to_create_session.
    session: {
      create: {
        before: async (session) => !(await isUserSuspended(getBetterAuthPrisma(), session.userId)),
      },
    },
  },
  user: {
    modelName: "User",
    // RNX-78: an email change takes effect only through the link sent to the new address (verify-email); the old
    // address stays the sign-in email until then. updateEmailWithoutVerification stays off.
    changeEmail: { enabled: true },
    fields: {
      image: "avatar",
    },
    additionalFields: {
      phone: { type: "string", required: false },
      company: { type: "string", required: false },
      jobTitle: { type: "string", required: false },
      timezone: { type: "string", required: false, defaultValue: "UTC" },
      locale: { type: "string", required: false, defaultValue: "en" },
      // RNX-100: never settable by the client (sign-up, update-user): only the back office changes a user's status.
      status: { type: "string", required: false, defaultValue: "active", input: false },
      firstName: { type: "string", required: false },
      lastName: { type: "string", required: false },
    },
  },
});

export type Auth = typeof auth;
