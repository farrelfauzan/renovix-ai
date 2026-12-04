import { errorName } from "../../../common/utils/error-name";

/** The error names an S3-compatible store gives for a key that does not exist (the AWS SDK's NoSuchKey; NotFound). */
const MISSING_OBJECT_ERRORS: readonly string[] = ["NoSuchKey", "NotFound"];

/**
 * RNX-127 (D490): whether a storage delete failed only because the object is already gone, which the purge counts as
 * deleted. AWS S3 answers such a delete with success; some S3-compatible stores answer 404.
 */
export function isMissingObjectError(error: unknown): boolean {
  return MISSING_OBJECT_ERRORS.includes(errorName(error));
}
