"use client";

import { useQuery } from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";
import { signInSecurityErrorMessage } from "@/lib/sign-in-security-error-message";
import { useAuthStore } from "@/lib/stores";

/**
 * RNX-345: confirms an email change with the token from the mail's link: Better Auth's verify-email, sent with the
 * signed-in session's cookie, so Better Auth completes the change on that session and creates none. The cookie can
 * outlive its session (proxy.ts only sees that it is there), so the session is checked first: without one the token
 * is never sent and the answer is null. Otherwise the answer is the new email; a refusal is the query's error, with
 * its message. A query (not a mutation) so it is sent once per token, also when React mounts the page twice; never
 * retried or refetched.
 */
export function useConfirmEmail(token: string | undefined) {
  const { setSessionAuth } = useAuthStore();
  return useQuery({
    queryKey: ["confirm-email", token],
    queryFn: async (): Promise<string | null> => {
      const session = await authClient.getSession();
      if (!session.data) return null;
      const result = await authClient.verifyEmail({ query: { token: token ?? "" } });
      // The client types the answer as { status } only; for an email change Better Auth also answers the updated user.
      const user = (result.data as { user?: { email: string; name: string; image?: string | null } } | null)?.user;
      if (result.error || !user) throw new Error(signInSecurityErrorMessage(result.error?.code ?? ""));
      setSessionAuth(user.email, user.name, user.image);
      return user.email;
    },
    enabled: Boolean(token),
    retry: false,
    staleTime: "static",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
