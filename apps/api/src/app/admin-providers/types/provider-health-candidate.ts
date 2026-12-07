/** RNX-432: a provider the health check tests now: its record id and the model slug its one test request sends. */
export type ProviderHealthCandidate = {
  readonly id: string;
  readonly slug: string;
};
