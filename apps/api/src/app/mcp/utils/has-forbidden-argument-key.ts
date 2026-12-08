import { MCP_FORBIDDEN_ARGUMENT_KEYS } from "../config/mcp-forbidden-argument-keys";

const MAX_ARGUMENT_DEPTH = 32;

/**
 * RNX-462: true when a tool call's arguments have an OWN key from MCP_FORBIDDEN_ARGUMENT_KEYS at any depth (objects and
 * arrays), or nest deeper than MAX_ARGUMENT_DEPTH (a refusal, as the walk stops there). The walk is iterative, so no
 * argument shape can overflow the stack. Only keys are read; values are never returned or logged.
 */
export function hasForbiddenArgumentKey(args: unknown): boolean {
  const pending: Array<{ value: unknown; depth: number }> = [{ value: args, depth: 0 }];
  while (pending.length > 0) {
    const { value, depth } = pending.pop() as { value: unknown; depth: number };
    if (!value || typeof value !== "object") continue;
    if (depth > MAX_ARGUMENT_DEPTH) return true;
    if (!Array.isArray(value) && Object.keys(value).some((key) => MCP_FORBIDDEN_ARGUMENT_KEYS.has(key))) return true;
    Object.values(value).forEach((child) => pending.push({ value: child, depth: depth + 1 }));
  }
  return false;
}
