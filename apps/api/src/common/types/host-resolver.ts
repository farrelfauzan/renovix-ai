/** Resolves a host name to every address it points at (A and AAAA); rejects when the host does not resolve. */
export type HostResolver = (hostname: string) => Promise<readonly string[]>;
