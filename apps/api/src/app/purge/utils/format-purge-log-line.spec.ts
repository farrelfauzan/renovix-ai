import { formatPurgeLogLine } from "./format-purge-log-line";

describe("RNX-127: formatPurgeLogLine", () => {
  it("lists every model with its purged, skipped and failed counts, in the order given", () => {
    const inputCounts = [
      { model: "Reminder", purged: 2, skipped: 0, failed: 1 },
      { model: "Workspace", purged: 0, skipped: 3, failed: 0 },
    ];

    const actual = formatPurgeLogLine(inputCounts);

    expect(actual).toBe("Soft-delete purge run: Reminder purged=2 skipped=0 failed=1, Workspace purged=0 skipped=3 failed=0");
  });
});
