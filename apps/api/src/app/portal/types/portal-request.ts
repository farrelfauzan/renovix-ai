import type { FastifyRequest } from "fastify";
import type { PortalIdentity } from "../guard/portal.guard";

/**
 * RNX-386: the Fastify request of a route with `@Access({ auth: ["portal"] })`, with the `portalIdentity` that
 * PortalGuard attaches (the portal session id, the tier and the optional signed-in user). It has no `user`.
 */
export type PortalRequest = FastifyRequest & {
  readonly portalIdentity: PortalIdentity;
};
