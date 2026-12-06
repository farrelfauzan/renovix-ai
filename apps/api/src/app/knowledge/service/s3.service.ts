import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { buildS3ClientConfig } from "../utils/build-s3-client-config";

@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(private readonly configService: ConfigService) {
    this.bucket = this.configService.getOrThrow<string>("S3_BUCKET");
    this.client = new S3Client(buildS3ClientConfig(this.configService));
  }

  async upload(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<string> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );

    this.logger.log(`Uploaded ${key} to S3`);
    return key;
  }

  async download(key: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );

    const stream = response.Body as NodeJS.ReadableStream;
    const chunks: Buffer[] = [];

    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }

    return Buffer.concat(chunks);
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );

    this.logger.log(`Deleted ${key} from S3`);
  }

  /**
   * RNX-127 (D490): deletes the object with this key and logs nothing, for the purge job, whose logs must not carry a
   * key (it holds the user id and the file name). S3 answers a delete of a missing key with success.
   */
  async deleteWithoutLog(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  buildKey(userId: string, knowledgeBaseId: string, filename: string): string {
    return `knowledge/${userId}/${knowledgeBaseId}/${Date.now()}-${filename}`;
  }

  async uploadWithDisposition(
    key: string,
    body: Buffer,
    contentType: string,
    filename: string,
  ): Promise<string> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentDisposition: `attachment; filename="${filename}"`,
      }),
    );

    this.logger.log(`Uploaded ${key} to S3`);
    return key;
  }

  /**
   * RNX-403: the URL is returned as signed. A SigV4 query-signed URL lists `host` in X-Amz-SignedHeaders, so a
   * rewritten host (the old S3_CDN_DOMAIN swap) fails verification; S3_CDN_DOMAIN is therefore not applied here.
   */
  async getPresignedUrl(
    key: string,
    filename: string,
    expiresIn = 3600,
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${filename}"`,
    });
    return getSignedUrl(this.client, command, { expiresIn });
  }
}
