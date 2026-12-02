import type { FastifyRequest } from "fastify";

/**
 * RNX-384: the Fastify request of a route a signed-in user reaches (`@Access({ auth: ["session"] })`), with the
 * `user` that CombinedAuthGuard attaches from the Better Auth session: `userId` and `email`. Not for a route that also
 * takes an API key: ApiKeyGuard attaches a different `user` (the key's owner, see api-key.guard.ts). `LoggedRequest`
 * is the logger's all-optional view of any request, whichever guard ran.
 */
export type AuthenticatedRequest = FastifyRequest & {
  readonly user: { readonly userId: string; readonly email: string };
};
