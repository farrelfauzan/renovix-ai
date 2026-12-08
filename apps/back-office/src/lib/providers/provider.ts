/**
 * A provider as GET /api/v1/admin/providers returns it (RX-177, apps/api ProviderView): never the key, only its last 4
 * characters. Only the fields this screen reads (D486); dates arrive as ISO 8601 strings.
 */
export type Provider = {
  readonly id: string;
  /** "9router" or "openai_compatible". */
  readonly type: string;
  readonly name: string;
  readonly baseUrl: string;
  /** "active" or "inactive" (a new provider, a paused one, or one whose key or base URL changed). */
  readonly status: string;
  readonly apiKeyHint: string;
  readonly lastTestedAt: string | null;
  /** "success", or the readable reason of the last failed test; null when untested since the last key or base URL change. */
  readonly lastTestResult: string | null;
  readonly modelCount: number;
};
