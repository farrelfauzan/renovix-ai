import type { S3ClientConfig } from "@aws-sdk/client-s3";
import type { ConfigService } from "@nestjs/config";
import { assertS3KeyPair } from "../../../common/utils/assert-s3-key-pair";

/**
 * RNX-403: the one S3 client config of the API. Static credentials only when S3_ACCESS_KEY_ID and
 * S3_SECRET_ACCESS_KEY are both set; with neither, no `credentials` key is passed and the SDK resolves its default
 * chain (the task role on AWS). One of the two alone throws, naming the missing variable.
 */
export function buildS3ClientConfig(configService: ConfigService): S3ClientConfig {
  const accessKeyId = configService.get<string>("S3_ACCESS_KEY_ID");
  const secretAccessKey = configService.get<string>("S3_SECRET_ACCESS_KEY");
  assertS3KeyPair(accessKeyId, secretAccessKey);
  const endpoint = configService.get<string>("S3_ENDPOINT") || undefined;
  const configuredRegion = configService.getOrThrow<string>("S3_REGION");
  const isGcsEndpoint = endpoint?.includes("storage.googleapis.com");
  const config: S3ClientConfig = {
    region: isGcsEndpoint ? "auto" : configuredRegion,
    endpoint,
    forcePathStyle: !!endpoint, // needed for an S3-compatible endpoint
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  };
  if (accessKeyId && secretAccessKey) config.credentials = { accessKeyId, secretAccessKey };
  return config;
}
