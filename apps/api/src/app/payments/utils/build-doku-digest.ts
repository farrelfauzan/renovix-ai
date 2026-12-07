import { createHash } from "node:crypto";

/** DOKU's Digest (RNX-401, non-SNAP signature docs): the base64 SHA-256 of the exact body bytes. */
export const buildDokuDigest = (body: Buffer): string => createHash("sha256").update(body).digest("base64");
