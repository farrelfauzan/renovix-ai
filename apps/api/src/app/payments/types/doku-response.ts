/** A DOKU answer as received (RNX-401): the HTTP status and the JSON body (undefined when it is not JSON). */
export type DokuResponse = {
  readonly status: number;
  readonly body: unknown;
};
