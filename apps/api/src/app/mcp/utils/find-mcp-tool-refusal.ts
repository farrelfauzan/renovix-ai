import { MCP_TOOL_POLICIES } from "../config/mcp-tool-policies";
import type { FindMcpToolRefusalInput } from "../types/find-mcp-tool-refusal-input";
import { hasFilledArgument } from "./has-filled-argument";
import { hasForbiddenArgumentKey } from "./has-forbidden-argument-key";

/**
 * RNX-452: the one check of the MCP tool policy (MCP_TOOL_POLICIES), used when a provider's tools are offered to a
 * model (without `args`) and again when one is called. Returns why the use is refused, or null when it is allowed.
 * RNX-462: a call whose arguments carry a __proto__, constructor or prototype key at any depth is refused too.
 * The reason names the rule only, never an argument value, so it can be logged and returned to the model.
 */
export function findMcpToolRefusal({ provider, toolName, args }: FindMcpToolRefusalInput): string | null {
  const policy = MCP_TOOL_POLICIES.get(provider);
  if (!policy?.tools.includes(toolName)) return "the tool is not in the provider's tool policy";
  if (args !== undefined && hasForbiddenArgumentKey(args)) return "the arguments carry a forbidden key or nest too deeply";
  const filled = policy.emptyArguments.get(toolName)?.find((field) => hasFilledArgument(args, field));
  return filled ? `the argument "${filled}" is not allowed` : null;
}
