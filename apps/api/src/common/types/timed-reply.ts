/** RNX-420: the raw response the timing hook waits on. */
export interface TimedReply {
  readonly raw: {
    readonly statusCode: number;
    once(event: "close", listener: () => void): unknown;
  };
}
