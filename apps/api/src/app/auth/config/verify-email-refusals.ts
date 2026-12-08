/**
 * RNX-453: how lib/auth's before hook refuses Better Auth's verify-email. Both are 401, as Better Auth's own
 * refusals there are. `otherUser` keeps Better Auth's INVALID_USER code, which the chat's confirm page already maps,
 * with a message of its own, so a spec can tell the hook's refusal from Better Auth's ("Invalid user").
 */
export const VERIFY_EMAIL_REFUSALS = {
  noSession: { code: "UNAUTHORIZED", message: "Sign in to confirm the email change." },
  otherUser: { code: "INVALID_USER", message: "This email change link is for another account." },
} as const;
