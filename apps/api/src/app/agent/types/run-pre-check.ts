import type { CreditAccountOwner } from "../../billing/types/credit-account-owner";
import type { ChatRequest } from "../../providers/provider.interface";

/**
 * RNX-200: what the refusals before a run read: a lower bound of the root agent's first request. RNX-31: and the run's
 * payer (AgentRunPolicyService.assertRunPayer), whose paid wallet must cover that call.
 */
export type RunPreCheck = {
  readonly payer: CreditAccountOwner;
  readonly firstCall: ChatRequest;
};
