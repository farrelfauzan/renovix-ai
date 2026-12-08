/** A key rotation (PATCH /api/v1/admin/providers/:id, RX-177): the new key, and a new base URL only when it changes (D197: a new base URL needs the key again). */
export type KeyRotationInput = {
  readonly apiKey: string;
  readonly baseUrl?: string;
};
