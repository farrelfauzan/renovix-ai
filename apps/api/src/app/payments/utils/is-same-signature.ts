import { timingSafeEqual } from "node:crypto";

/** True when the presented signature equals the expected one (RNX-401): constant time on equal-length bytes; another length is false. */
export function isSameSignature(presented: string, expected: string): boolean {
  const actual = Buffer.from(presented);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}
