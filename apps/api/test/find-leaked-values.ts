const MIN_PHONE_DIGITS = 8;

/**
 * RNX-476: the values that `text` contains, ignoring case. A value with at least 8 digits (a phone) is also looked for
 * as its digits alone, at full length, so a phone written without spaces is caught, while a generated id is never
 * mistaken for a fragment of it.
 */
export function findLeakedValues(text: string, values: readonly string[]): string[] {
  const haystack = text.toLowerCase();
  return values.filter((value) => {
    const digits = value.replace(/\D/g, "");
    const candidates = digits.length >= MIN_PHONE_DIGITS ? [value, digits] : [value];
    return candidates.some((candidate) => haystack.includes(candidate.toLowerCase()));
  });
}
