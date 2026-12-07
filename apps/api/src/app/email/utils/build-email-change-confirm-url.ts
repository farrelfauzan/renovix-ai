/** The chat page that confirms a new email address with the signed-in session (RNX-345). */
const CONFIRM_EMAIL_PATH = "/settings/confirm-email";
/** The chat origin when APP_BASE_URL is not set, the same as EmailTemplateService's. */
const DEFAULT_APP_BASE_URL = "https://chat.renovix.id";

/**
 * RNX-345: the link in the email-change mail. It opens the chat's confirm page, which needs a signed-in session and
 * then calls Better Auth's verify-email with it. Never Better Auth's own verify-email URL: opened without a session,
 * that one signs the browser in to the account (a new session) and completes the change.
 */
export function buildEmailChangeConfirmUrl({
  token,
  appBaseUrl = DEFAULT_APP_BASE_URL,
}: {
  readonly token: string;
  readonly appBaseUrl?: string;
}): string {
  return `${appBaseUrl}${CONFIRM_EMAIL_PATH}?token=${encodeURIComponent(token)}`;
}
