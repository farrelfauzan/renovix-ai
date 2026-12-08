/** A provider's last test as the screen shows it: passed, failed with its reason, or not tested since the last key or base URL change. */
export type TestResultSummary =
  | { readonly state: "passed" }
  | { readonly state: "failed"; readonly reason: string }
  | { readonly state: "untested" };
