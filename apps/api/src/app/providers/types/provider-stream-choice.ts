/**
 * RNX-387: the first choice of a streamed provider payload as `chatStream` reads it: its finish reason and the
 * content or tool calls of its delta. Raw provider JSON, not checked.
 */
export type ProviderStreamChoice = {
  readonly finish_reason?: string | null;
  readonly delta?: { readonly content?: unknown; readonly tool_calls?: unknown };
};
