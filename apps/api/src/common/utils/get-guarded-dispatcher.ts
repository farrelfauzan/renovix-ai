import type { Agent } from "undici";
import { createGuardedDispatcher } from "./create-guarded-dispatcher";
import { resolveHostAddresses } from "./resolve-host-addresses";

let dispatcher: Agent | undefined;

/** RNX-445: the process's one guarded dispatcher (real DNS), created on first use. */
export function getGuardedDispatcher(): Agent {
  dispatcher ??= createGuardedDispatcher(resolveHostAddresses);
  return dispatcher;
}
