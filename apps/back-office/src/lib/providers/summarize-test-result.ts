import type { TestResultSummary } from "./test-result-summary";

/** What the API stores in lastTestResult after a working test (apps/api config/provider-test-result.ts). */
const SUCCESS = "success";

/**
 * A provider's lastTestResult as the screen shows it: only "success" is a pass; any other text is the failure's reason,
 * shown as it is (RNX-433 AC9: e.g. a stored key that can no longer be decrypted); null is untested.
 */
export function summarizeTestResult(lastTestResult: string | null): TestResultSummary {
  if (lastTestResult === null) return { state: "untested" };
  if (lastTestResult === SUCCESS) return { state: "passed" };
  return { state: "failed", reason: lastTestResult };
}
