/** RNX-420: the fields of the timing line each request writes when it completes. Nothing else (no body, header, query string or cookie). */
export interface RequestTimingLine {
  readonly method: string;
  /** The route pattern (e.g. `/api/v1/agents/:id`), or the placeholder for a request that matched no route. */
  readonly route: string;
  readonly status: number;
  /** Milliseconds from the request arriving to its response closing, so a stream counts until it ends. */
  readonly durationMs: number;
  readonly requestId: string;
}
