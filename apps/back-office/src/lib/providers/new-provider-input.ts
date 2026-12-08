/** What POST /api/v1/admin/providers takes besides the reason (RX-177): the key is write-only and never shown again. */
export type NewProviderInput = {
  readonly type: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly apiKey: string;
};
