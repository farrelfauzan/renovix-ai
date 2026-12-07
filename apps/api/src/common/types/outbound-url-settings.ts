/** How strictly an outbound URL is checked (RNX-445): production demands https; `allowPrivate` is a development and test opt-out. */
export type OutboundUrlSettings = {
  readonly isProduction: boolean;
  readonly allowPrivate: boolean;
};
