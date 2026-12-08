/** RNX-420: the parts of a Fastify request the timing hook reads (typed by use: two fastify versions are installed). */
export interface TimedRequest {
  readonly id: string;
  readonly method: string;
  readonly routeOptions?: { readonly url?: string };
}
