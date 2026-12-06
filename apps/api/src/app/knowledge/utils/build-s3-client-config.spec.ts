import { S3Client } from "@aws-sdk/client-s3";
import type { ConfigService } from "@nestjs/config";
import { buildS3ClientConfig } from "./build-s3-client-config";

// RNX-403: static keys only when both are set; otherwise the SDK default credential chain.
const configOf = (values: Record<string, string>): ConfigService =>
  ({
    get: (name: string) => values[name],
    getOrThrow: (name: string) => {
      if (values[name] === undefined) throw new TypeError(`Configuration key "${name}" does not exist`);
      return values[name];
    },
  }) as unknown as ConfigService;

const baseValues = { S3_BUCKET: "test-bucket", S3_REGION: "ap-southeast-1" };

describe("RNX-403: buildS3ClientConfig", () => {
  it("AC1: passes no credentials without static keys, so the SDK resolves the default chain", async () => {
    const savedEnv = { id: process.env.AWS_ACCESS_KEY_ID, secret: process.env.AWS_SECRET_ACCESS_KEY };
    process.env.AWS_ACCESS_KEY_ID = "AKIAFAKEFROMCHAIN";
    process.env.AWS_SECRET_ACCESS_KEY = "fake-chain-secret";
    try {
      const actualConfig = buildS3ClientConfig(configOf(baseValues));
      expect(actualConfig).not.toHaveProperty("credentials");
      const actualCredentials = await new S3Client(actualConfig).config.credentials();
      expect(actualCredentials.accessKeyId).toBe("AKIAFAKEFROMCHAIN");
    } finally {
      if (savedEnv.id === undefined) delete process.env.AWS_ACCESS_KEY_ID;
      else process.env.AWS_ACCESS_KEY_ID = savedEnv.id;
      if (savedEnv.secret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = savedEnv.secret;
    }
  });

  it("AC1: treats two empty keys as unset", () => {
    const actualConfig = buildS3ClientConfig(configOf({ ...baseValues, S3_ACCESS_KEY_ID: "", S3_SECRET_ACCESS_KEY: "" }));
    expect(actualConfig).not.toHaveProperty("credentials");
  });

  it("AC2: uses the static keys when both are set", async () => {
    const inputValues = { ...baseValues, S3_ACCESS_KEY_ID: "AKIAFAKESTATIC", S3_SECRET_ACCESS_KEY: "fake-static-secret" };
    const actualConfig = buildS3ClientConfig(configOf(inputValues));
    expect(actualConfig.credentials).toEqual({ accessKeyId: "AKIAFAKESTATIC", secretAccessKey: "fake-static-secret" });
    const actualCredentials = await new S3Client(actualConfig).config.credentials();
    expect(actualCredentials.accessKeyId).toBe("AKIAFAKESTATIC");
  });

  it.each([
    ["S3_ACCESS_KEY_ID", "AKIAFAKEONLYKEYID", "S3_SECRET_ACCESS_KEY"],
    ["S3_SECRET_ACCESS_KEY", "fake-secret-only-value", "S3_ACCESS_KEY_ID"],
  ])("AC3 and AC5: refuses %s set alone, naming %s and no value", (setName, inputValue, missingName) => {
    const actualCall = (): unknown => buildS3ClientConfig(configOf({ ...baseValues, [setName]: inputValue }));
    expect(actualCall).toThrow(`${missingName} must be set`);
    expect(actualCall).not.toThrow(inputValue);
  });

  it("keeps region, endpoint and forcePathStyle as before", () => {
    const actualConfig = buildS3ClientConfig(configOf({ ...baseValues, S3_ENDPOINT: "https://storage.googleapis.com" }));
    expect(actualConfig).toMatchObject({ region: "auto", endpoint: "https://storage.googleapis.com", forcePathStyle: true });
    const actualPlain = buildS3ClientConfig(configOf(baseValues));
    expect(actualPlain).toMatchObject({ region: "ap-southeast-1", endpoint: undefined, forcePathStyle: false });
  });
});
