/**
 * What a DOKU non-SNAP signature is computed over (RNX-401): the four header components, the Digest (null for a call
 * without a body), and the secret key it is keyed with.
 */
export type DokuSignatureInput = {
  readonly clientId: string;
  readonly requestId: string;
  readonly requestTimestamp: string;
  readonly requestTarget: string;
  readonly digest: string | null;
  readonly secretKey: string;
};
