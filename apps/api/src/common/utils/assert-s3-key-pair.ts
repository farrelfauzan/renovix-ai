/**
 * RNX-403: the S3 static key is a pair. Both set (non-empty) means static credentials, neither set means the SDK
 * default credential chain (the ECS task role on AWS); one alone is refused. The error names the missing variable,
 * never a value.
 */
export function assertS3KeyPair(accessKeyId: string | undefined, secretAccessKey: string | undefined): void {
  if (accessKeyId && !secretAccessKey) {
    throw new Error("S3_SECRET_ACCESS_KEY must be set when S3_ACCESS_KEY_ID is set (set both or neither)");
  }
  if (secretAccessKey && !accessKeyId) {
    throw new Error("S3_ACCESS_KEY_ID must be set when S3_SECRET_ACCESS_KEY is set (set both or neither)");
  }
}
