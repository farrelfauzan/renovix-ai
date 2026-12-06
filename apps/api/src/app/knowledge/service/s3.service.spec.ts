import type { ConfigService } from "@nestjs/config";
import { S3Service } from "./s3.service";

// RNX-43 (AC4): S3_ENDPOINT is optional; without it the service starts and signed URLs are kept as they are.
// RNX-403 (AC4): signed URLs keep the S3 host, because SigV4 signs `host`; S3_CDN_DOMAIN is read by nothing.
const configOf = (values: Record<string, string>): ConfigService =>
  ({
    get: (name: string) => values[name],
    getOrThrow: (name: string) => {
      if (values[name] === undefined) throw new TypeError(`Configuration key "${name}" does not exist`);
      return values[name];
    },
  }) as unknown as ConfigService;

const baseValues = {
  S3_BUCKET: "test-bucket",
  S3_REGION: "ap-southeast-1",
  S3_ACCESS_KEY_ID: "test-access-key-not-real",
  S3_SECRET_ACCESS_KEY: "test-secret-key-not-real",
};

describe("S3Service without S3_ENDPOINT", () => {
  it("is constructed", () => {
    expect(() => new S3Service(configOf(baseValues))).not.toThrow();
  });

  it("keeps the signed URL", async () => {
    const service = new S3Service(configOf(baseValues));
    await expect(service.getPresignedUrl("key", "file.txt")).resolves.toContain("test-bucket");
  });
});

describe("RNX-403 AC4: a presigned URL with a leftover S3_CDN_DOMAIN in the environment", () => {
  it("keeps the S3 host, which is a signed header, and does not use the CDN host", async () => {
    const service = new S3Service(configOf({ ...baseValues, S3_CDN_DOMAIN: "cdn.example.test" }));
    const actualUrl = new URL(await service.getPresignedUrl("key", "file.txt"));
    expect(actualUrl.host).toContain("amazonaws.com");
    expect(actualUrl.host).not.toContain("cdn.example.test");
    expect(actualUrl.searchParams.get("X-Amz-SignedHeaders")).toContain("host");
  });
});

describe("RNX-403 AC1: a presigned URL with neither S3 key set", () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it("is signed with the credential from the SDK default chain", async () => {
    const expectedAccessKeyId = "AKIADEFAULTCHAINTEST";
    process.env.AWS_ACCESS_KEY_ID = expectedAccessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = "default-chain-secret-not-real";
    delete process.env.AWS_SESSION_TOKEN;
    const { S3_ACCESS_KEY_ID: _id, S3_SECRET_ACCESS_KEY: _secret, ...inputValues } = baseValues;
    const service = new S3Service(configOf(inputValues));
    const actualUrl = new URL(await service.getPresignedUrl("key", "file.txt"));
    expect(actualUrl.searchParams.get("X-Amz-Credential")).toMatch(new RegExp(`^${expectedAccessKeyId}/`));
  });
});

describe("RNX-403 AC1 and AC3: S3Service credentials", () => {
  it("is constructed with neither key (default credential chain)", () => {
    const { S3_ACCESS_KEY_ID: _id, S3_SECRET_ACCESS_KEY: _secret, ...inputValues } = baseValues;
    expect(() => new S3Service(configOf(inputValues))).not.toThrow();
  });

  it("refuses one key alone, naming the missing variable", () => {
    const { S3_SECRET_ACCESS_KEY: _secret, ...inputValues } = baseValues;
    expect(() => new S3Service(configOf(inputValues))).toThrow("S3_SECRET_ACCESS_KEY must be set");
  });
});
