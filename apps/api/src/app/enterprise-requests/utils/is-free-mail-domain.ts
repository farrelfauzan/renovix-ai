import { FREE_MAIL_DOMAINS } from "../config/free-mail-domains";

/** RNX-32: whether an email domain (lower case) is one of FREE_MAIL_DOMAINS. */
export function isFreeMailDomain(domain: string): boolean {
  return FREE_MAIL_DOMAINS.includes(domain);
}
