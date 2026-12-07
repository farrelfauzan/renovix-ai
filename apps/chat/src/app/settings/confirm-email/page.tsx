import { ConfirmEmail } from "@/components/settings/confirm-email/confirm-email";

/**
 * RNX-345: the page the email-change mail links to (`?token=`). proxy.ts keeps its query string through the sign-in
 * redirect; next.config.js sends it with `Referrer-Policy: no-referrer`.
 */
export default async function ConfirmEmailPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <ConfirmEmail token={typeof token === "string" ? token : undefined} />;
}
