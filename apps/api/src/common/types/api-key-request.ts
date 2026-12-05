import type { ApiKeyOwner } from "../../app/auth/types/api-key-owner";

/**
 * RNX-387: what a route that takes an API key (`@Access({ auth: ["apiKey"] })`) reads of its request: the `user` that
 * ApiKeyGuard attaches, the key's owner. The key's id and allowed tiers are optional, as they are for ChatService's
 * caller (a caller without them, such as a test, is not limited by a key). Not for a session route: that is
 * `AuthenticatedRequest`.
 */
export type ApiKeyRequest = {
  readonly user: Pick<ApiKeyOwner, "id" | "email"> & Partial<Pick<ApiKeyOwner, "apiKeyId" | "allowedTiers">>;
};
