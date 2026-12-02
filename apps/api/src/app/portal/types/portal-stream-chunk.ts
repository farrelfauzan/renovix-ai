/**
 * RNX-386: one parsed chunk of a provider's stream as the portal reads it: the text of the first choice's delta and the
 * usage report. The chunk is not checked, so every field may be absent.
 */
export type PortalStreamChunk = {
  readonly choices?: { readonly delta?: { readonly content?: string } }[];
  readonly usage?: unknown;
};
