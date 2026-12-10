/** A JSON object value (RNX-471's bank details), not an array or a Decimal: it has no toString of its own. */
const isJsonObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && value.toString === Object.prototype.toString;

/** An object as JSON with its keys sorted, so the same fields in another order (jsonb reorders them) compare equal. */
const sortedJson = (value: Record<string, unknown>): string => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));

/** A value as text, so a Decimal column and the number it was written from compare equal. */
const asText = (value: unknown): string => (Array.isArray(value) ? JSON.stringify(value) : isJsonObject(value) ? sortedJson(value) : String(value));

/** True when `row` holds every value of `values` (only the keys of `values` are compared). */
export function hasSameValues(row: object, values: object): boolean {
  const columns = row as Record<string, unknown>;
  return Object.entries(values).every(([key, value]) => asText(columns[key]) === asText(value));
}
