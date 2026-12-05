/**
 * RNX-387: the JSON body of a provider's embeddings answer as `embed` reads it: one vector per input in `data`, and
 * the token usage when the provider reports it. The raw response, not checked beyond the vector length.
 */
export type EmbeddingResponseBody = {
  readonly data: ReadonlyArray<{ readonly embedding: number[] }>;
  readonly usage?: { readonly total_tokens?: number };
};
