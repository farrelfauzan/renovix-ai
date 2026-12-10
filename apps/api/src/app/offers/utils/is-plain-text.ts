/** Text that may not become markup or a link: no "<", no ">" and no "://" (RNX-471). */
const MARKUP_OR_LINK = /[<>]|:\/\//;

/** True when the text holds no "<", ">" or "://" (RNX-471: bank details are plain text, shown as they are typed). */
export function isPlainText(text: string): boolean {
  return !MARKUP_OR_LINK.test(text);
}
