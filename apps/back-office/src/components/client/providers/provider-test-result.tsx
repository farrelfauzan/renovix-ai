"use client";

import { summarizeTestResult } from "@/lib/providers/summarize-test-result";
import { formatDateTime } from "@/lib/users/format-date-time";

const PILL_CLASS = "w-fit whitespace-nowrap rounded-rx-pill px-2 py-0.5 font-mono text-[11px] tracking-[0.05em] uppercase";

type ProviderTestResultProps = {
  readonly lastTestResult: string | null;
  readonly lastTestedAt: string | null;
};

/**
 * A provider's last test (manual or the health check): passed, failed with its reason as the API stored it (RNX-433 AC9:
 * a stored key that can no longer be decrypted is a failure, never the old success), or not tested since the last key
 * or base URL change. The time it ran is shown under it.
 */
export function ProviderTestResult({ lastTestResult, lastTestedAt }: ProviderTestResultProps) {
  const summary = summarizeTestResult(lastTestResult);
  const testedAt = lastTestedAt && <span className="text-xs text-rx-muted">{formatDateTime(lastTestedAt)}</span>;
  if (summary.state === "untested") return <span className="text-rx-muted">Not tested</span>;
  if (summary.state === "passed") {
    return (
      <span className="flex flex-col gap-0.5">
        <span className={`${PILL_CLASS} bg-rx-green-tint text-rx-green`}>passed</span>
        {testedAt}
      </span>
    );
  }
  return (
    <span className="flex flex-col gap-0.5">
      <span className={`${PILL_CLASS} bg-rx-red-tint text-rx-red-text`}>failed</span>
      <span className="break-words text-xs text-rx-red-text">{summary.reason}</span>
      {testedAt}
    </span>
  );
}
