import type { DokuConfig } from "./doku-config";
import type { DokuTransport } from "./doku-transport";

/** How a DokuProvider is built (RNX-401): its validated configuration and the transport that sends the signed calls. */
export type DokuProviderOptions = {
  readonly config: DokuConfig;
  readonly transport: DokuTransport;
};
