import { withPurgeAt } from "../../../common/utils/with-purge-at";
import { purgeCutoff } from "./purge-cutoff";

describe("RNX-127: purgeCutoff", () => {
  const inputNow = new Date("2026-12-04T03:00:00.000Z");

  it("is 30 days before now", () => {
    const actual = purgeCutoff(inputNow);

    expect(actual.toISOString()).toBe("2026-11-04T03:00:00.000Z");
  });

  it("matches withPurgeAt: a row deleted at the cutoff shows now as its purgeAt", () => {
    const actual = withPurgeAt({ deletedAt: purgeCutoff(inputNow) });

    expect(actual.purgeAt).toEqual(inputNow);
  });
});
