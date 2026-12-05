import { formatUtcDay } from "./format-utc-day";

describe("formatUtcDay", () => {
  it("returns the UTC day, not the local one", () => {
    const inputDate = new Date("2026-12-04T23:59:59.999Z");

    const actualDay = formatUtcDay(inputDate);

    expect(actualDay).toBe("2026-12-04");
  });
});
