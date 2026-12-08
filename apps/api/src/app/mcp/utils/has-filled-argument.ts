/** RNX-452: true when a tool call's arguments set `field` to anything but undefined, null, "" or an empty array. */
export function hasFilledArgument(args: unknown, field: string): boolean {
  if (!args || typeof args !== "object") return false;
  const value = (args as Record<string, unknown>)[field];
  return !(value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0));
}
