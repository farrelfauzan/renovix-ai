/** A DOKU Request-Timestamp (RNX-401): UTC ISO 8601 to the second, e.g. `2020-08-11T08:45:42Z`. */
export const toDokuTimestamp = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/, "Z");
