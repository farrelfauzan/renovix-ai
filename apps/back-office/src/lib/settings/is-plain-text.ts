/** Markup or a link: "<", ">" or "://" (the API's rule for the bank-transfer fields, RNX-471; the API stays the authority). */
const MARKUP_OR_LINK = /[<>]|:\/\//;

/** True when the text holds no "<", ">" or "://", so the form can say so in plain words before it is sent. */
export function isPlainText(text: string): boolean {
  return !MARKUP_OR_LINK.test(text);
}
