import { Logger } from "@nestjs/common";
import { REQUEST_TIMING_LOG_CONTEXT } from "../config/request-timing-log-context";
import { UNMATCHED_ROUTE_PLACEHOLDER } from "../config/unmatched-route-placeholder";
import type { RequestTimingLine } from "../types/request-timing-line";
import type { TimedReply } from "../types/timed-reply";
import type { TimedRequest } from "../types/timed-request";

const NANOSECONDS_PER_MILLISECOND = 1_000_000n;
const logger = new Logger(REQUEST_TIMING_LOG_CONTEXT);

/**
 * RNX-420: a Fastify `onRequest` hook. Starts a clock and writes one timing line when the raw response closes. The
 * response `close` event, not Fastify's `onResponse`, because a route that writes `reply.raw` itself (the SSE routes)
 * never reaches `onResponse`; `close` fires once when the response ends and once when the client leaves mid-stream.
 * The line holds method, route pattern, status, duration and request id only.
 */
export function logRequestTiming(request: TimedRequest, reply: TimedReply, done: () => void): void {
  const startedAt = process.hrtime.bigint();
  reply.raw.once("close", () => {
    const line: RequestTimingLine = {
      method: request.method,
      route: request.routeOptions?.url || UNMATCHED_ROUTE_PLACEHOLDER,
      status: reply.raw.statusCode,
      durationMs: Number((process.hrtime.bigint() - startedAt) / NANOSECONDS_PER_MILLISECOND),
      requestId: request.id,
    };
    logger.log(line);
  });
  done();
}
