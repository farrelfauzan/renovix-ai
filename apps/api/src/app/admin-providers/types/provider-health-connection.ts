/** RNX-433: what the health check reads for one provider: the base URL, the decrypted key (null: it does not open), and the row version the check is for. */
export type ProviderHealthConnection = {
  readonly baseUrl: string;
  readonly apiKey: string | null;
  /** The row's updatedAt when read: the result is stored only if the row has not changed since. */
  readonly updatedAt: Date;
};
