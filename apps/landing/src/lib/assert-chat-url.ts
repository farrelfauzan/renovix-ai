/**
 * Fails the build when NEXT_PUBLIC_CHAT_URL is missing (RNX-405): a static export inlines it into the sign-in and
 * sign-up links, so a build without it would ship links to nowhere. The root layout calls this while each page is
 * prerendered; next.config.js cannot throw instead, because Nx also loads that file to build its project graph.
 */
export function assertChatUrl(): void {
  if (!process.env.NEXT_PUBLIC_CHAT_URL) {
    throw new Error('NEXT_PUBLIC_CHAT_URL is not set: the landing build needs the chat portal URL for its sign-in and sign-up links.');
  }
}
