/**
 * RNX-384: the `message` of a caught value, `undefined` when it has none. For a thrown Error this is its message; a
 * thrown string, number, null or undefined has no message, so it gives `undefined` instead of throwing.
 */
export function readErrorMessage(error: unknown): unknown {
  return typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
}
