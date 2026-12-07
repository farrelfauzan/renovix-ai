"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@performa-ai/ui/components/button";
import { useConfirmEmail } from "@/hooks/use-confirm-email";
import { signInSecurityErrorMessage } from "@/lib/sign-in-security-error-message";

const SIGN_IN_SECURITY_PATH = "/settings/sign-in-security";

/**
 * RNX-345: the page the email-change mail links to. It sends the link's token to Better Auth's verify-email once, with
 * the signed-in session (proxy.ts sends a browser without a session cookie to /login first, with this page as the
 * redirect), then shows the new email or why the change was refused. Without a live session it goes to /login.
 */
export function ConfirmEmail({ token }: { token?: string }) {
  const router = useRouter();
  const confirmEmail = useConfirmEmail(token);
  useEffect(() => {
    if (!token || confirmEmail.data !== null) return;
    const page = `/settings/confirm-email?token=${encodeURIComponent(token)}`;
    router.replace(`/login?redirect=${encodeURIComponent(page)}`);
  }, [token, confirmEmail.data, router]);
  const errorMessage = token ? confirmEmail.error?.message : signInSecurityErrorMessage("INVALID_TOKEN");
  if (!errorMessage && !confirmEmail.data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center px-4">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Confirming your new email address" />
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      {errorMessage ? (
        <>
          <AlertTriangle className="h-10 w-10 text-destructive" aria-hidden />
          <h1 className="text-lg font-semibold">Your email was not changed</h1>
          <p role="alert" className="text-sm text-muted-foreground">
            {errorMessage}
          </p>
        </>
      ) : (
        <>
          <CheckCircle2 className="h-10 w-10 text-rx-green" aria-hidden />
          <h1 className="text-lg font-semibold">Your email has changed</h1>
          <p role="status" className="text-sm text-muted-foreground">
            You now sign in with <strong className="break-all text-foreground">{confirmEmail.data}</strong>.
          </p>
        </>
      )}
      <Button asChild variant={errorMessage ? "outline" : "default"}>
        <Link href={SIGN_IN_SECURITY_PATH}>Go to Sign-in and security</Link>
      </Button>
    </div>
  );
}
