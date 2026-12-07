/**
 * The `lastTestResult` values a provider test writes besides a failure's own reason (RNX-177, RNX-432): `success`
 * after a working test (activation requires it), and `failed` when the provider gave no reason. One place, so the
 * manual test, the health job and the repository's activation check cannot drift apart.
 */
export const PROVIDER_TEST_RESULT = { success: "success", failed: "The test failed" } as const;
