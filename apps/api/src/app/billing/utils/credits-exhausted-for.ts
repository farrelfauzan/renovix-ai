import { POOL_CREDITS_EXHAUSTED_MESSAGE } from "../config/pool-credits-exhausted-message";
import { CreditsExhaustedException } from "../errors/credits-exhausted.exception";
import type { CreditAccountOwner } from "../types/credit-account-owner";

/** RNX-31: the 402 CREDITS_EXHAUSTED for this owner's wallet: a company pool asks the member to ask their admin. */
export function creditsExhaustedFor(owner: CreditAccountOwner): CreditsExhaustedException {
  return owner.companyId === undefined ? new CreditsExhaustedException() : new CreditsExhaustedException(POOL_CREDITS_EXHAUSTED_MESSAGE);
}
