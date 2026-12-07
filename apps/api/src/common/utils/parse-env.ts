import { envSchema } from "../config/env.schema";
import type { AppEnv } from "../types/app-env";
import { assertPrivateUrlsNotAllowed } from "./assert-private-urls-not-allowed";
import { assertRequiredEmail } from "./assert-required-email";
import { assertRequiredPublicUrl } from "./assert-required-public-url";
import { assertRequiredSecrets } from "./assert-required-secrets";
import { assertS3KeyPair } from "./assert-s3-key-pair";

/**
 * RNX-43: validates the environment once, first thing in bootstrap, before anything reads a secret. Throws one
 * error that names every variable refused (the secrets first) and never a value; returns the typed values.
 */
export function parseEnv(env: NodeJS.ProcessEnv): AppEnv {
  const problems: string[] = [];
  try {
    assertRequiredSecrets(env);
  } catch (err) {
    problems.push(err instanceof Error ? err.message : "a required secret is invalid");
  }
  try {
    assertRequiredEmail(env);
  } catch (err) {
    problems.push(err instanceof Error ? err.message : "a required email setting is missing");
  }
  try {
    assertRequiredPublicUrl(env);
  } catch (err) {
    problems.push(err instanceof Error ? err.message : "API_PUBLIC_URL is invalid");
  }
  try {
    assertPrivateUrlsNotAllowed(env);
  } catch (err) {
    problems.push(err instanceof Error ? err.message : "ALLOW_PRIVATE_PROVIDER_URLS is invalid");
  }
  try {
    assertS3KeyPair(env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY);
  } catch (err) {
    problems.push(err instanceof Error ? err.message : "the S3 key pair is invalid");
  }
  const result = envSchema.safeParse(env);
  if (!result.success) problems.push(...result.error.issues.map((issue) => issue.message));
  if (problems.length) throw new Error(`Invalid environment: ${problems.join("; ")}`);
  return result.data as AppEnv;
}
