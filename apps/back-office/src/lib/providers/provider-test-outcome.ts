/** The answer of POST /api/v1/admin/providers/:id/test (RX-177): passed, or failed with its readable reason. */
export type ProviderTestOutcome = {
  readonly isSuccessful: boolean;
  readonly reason: string | null;
};
