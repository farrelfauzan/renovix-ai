/** One DOKU call the adapter makes (RNX-401): the method, the path, the JSON body (null: none), the Request-Id, and the timeout. */
export type DokuCall = {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body: Readonly<Record<string, unknown>> | null;
  readonly requestId: string;
  readonly timeoutMs: number;
};
