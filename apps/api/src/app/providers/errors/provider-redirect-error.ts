import { ProviderHttpError } from "./provider-http-error";

/** RNX-445: the fixed text of a provider answer that is a redirect (D197: never the Location or any provider text). */
const REDIRECT_TEXT = "Provider answered with a redirect; redirects are not followed";

/**
 * RNX-445: the provider answered 3xx. Redirects are never followed (the target could be an internal address the
 * base URL guard would refuse) and the Location is never kept. A ProviderHttpError of kind unavailable carrying the
 * 3xx status, so it is not retried, not a failover and not counted by the circuit breaker (status under 500), with its own fixed message.
 */
export class ProviderRedirectError extends ProviderHttpError {
  constructor(status: number) {
    super({ status, kind: "unavailable" });
    this.name = "ProviderRedirectError";
    this.message = REDIRECT_TEXT;
  }
}
