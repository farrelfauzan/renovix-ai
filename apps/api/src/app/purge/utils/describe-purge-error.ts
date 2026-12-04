import { errorName } from "../../../common/utils/error-name";

/** A Prisma error code (P2003, P2010, ...): a fixed code that never carries row values. */
const PRISMA_ERROR_CODE = /^P\d{4}$/;

/**
 * RNX-127: what the purge may log about a failed row: the error's class name and, for a Prisma error, its code. Never its
 * message or meta, which can carry row values (names, message text, ids).
 */
export function describePurgeError(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && PRISMA_ERROR_CODE.test(code) ? `${errorName(error)} ${code}` : errorName(error);
}
