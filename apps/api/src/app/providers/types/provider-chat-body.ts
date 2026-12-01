import type { ChatMessage } from "../provider.interface";

/**
 * RNX-11: the JSON body of a provider's chat completion as `chat` reads it. It is the raw response, not yet checked
 * (the adapter reads `choices` as the provider's contract promises and `usage` goes through `readUsage`).
 */
export type ProviderChatBody = {
  readonly id: string;
  readonly choices: ReadonlyArray<{
    readonly message: ChatMessage & { readonly tool_calls?: unknown };
    readonly finish_reason: string;
  }>;
  readonly usage?: unknown;
};
