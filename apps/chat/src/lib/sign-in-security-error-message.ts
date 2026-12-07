/** Better Auth's error codes in the `error` query parameter it sends the browser back with, and what they mean here. */
const MESSAGES: Readonly<Record<string, string>> = {
  "email_doesn't_match":
    "That account uses a different email address. You can only link a Google or GitHub account with the same email as your Renovix account.",
  account_already_linked_to_different_user: "That account is already linked to another Renovix account.",
  INVALID_TOKEN: "The email change link is not valid. Ask for a new one.",
  TOKEN_EXPIRED: "The email change link has expired. Ask for a new one.",
  // RNX-345: verify-email's refusals on the confirm page (USER_NOT_FOUND: the link was already used).
  INVALID_USER: "This link is for another account. Sign in with the account that asked for the change, then open the link again.",
  USER_NOT_FOUND: "The email change link is not valid. Ask for a new one.",
};

/** RNX-78: the message shown for the `error` Better Auth puts on the settings URL after a link or an email confirmation. */
export function signInSecurityErrorMessage(code: string): string {
  return MESSAGES[code] ?? "That did not work. Please try again.";
}
