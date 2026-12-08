import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { verifyJWT } from "better-auth/crypto";
import { VERIFY_EMAIL_REFUSALS } from "../app/auth/config/verify-email-refusals";
import type { EmailVerificationTokenPayload } from "../app/auth/types/email-verification-token-payload";

/**
 * RNX-453: Better Auth's before hook for /verify-email. Without a session, Better Auth's verify-email creates one for
 * the account and completes the change, so whoever holds the mail is signed in without a password. This hook refuses
 * the call unless it has a session of the user the token was issued for, before Better Auth verifies the token or
 * creates a session. The token's user is the `email` Better Auth signed into it, read with Better Auth's own
 * verifyJWT and secret; a token that does not verify is left to Better Auth (TOKEN_EXPIRED, INVALID_TOKEN). The
 * token is never logged. Every other path passes through unchanged.
 */
export const requireVerifyEmailOwnerSession = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/verify-email") return;
  const session = await getSessionFromCtx(ctx);
  if (!session) throw APIError.from("UNAUTHORIZED", VERIFY_EMAIL_REFUSALS.noSession);
  const payload = await verifyJWT<EmailVerificationTokenPayload>(String(ctx.query?.token ?? ""), ctx.context.secret);
  if (payload && payload.email?.toLowerCase() !== session.user.email.toLowerCase()) {
    throw APIError.from("UNAUTHORIZED", VERIFY_EMAIL_REFUSALS.otherUser);
  }
});
