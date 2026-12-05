/**
 * RNX-387: one parsed SSE payload of a provider stream as `readCompletionDelta` reads it: the first choice's text delta
 * and finish reason, and the usage report (unchecked, it goes through `readUsage`). Raw provider JSON.
 */
export type ProviderStreamPayload = {
  readonly choices?: ReadonlyArray<{
    readonly delta?: { readonly content?: string };
    readonly finish_reason?: string | null;
  }>;
  readonly usage?: unknown;
};
