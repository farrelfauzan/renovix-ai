import { isPlainText } from "./is-plain-text";

describe("isPlainText (RNX-471)", () => {
  it.each(["Bank Central Asia", "Transfer to 1234567890, then email billing@example.com", "Line one\nLine two (BCA) 50% - Rp 1.000"])("accepts plain text: %s", (inputText) => {
    expect(isPlainText(inputText)).toBe(true);
  });

  it.each(["<b>Bank</b>", "a > b", "pay at https://example.com/pay", "ftp://host"])("refuses markup or a link: %s", (inputText) => {
    expect(isPlainText(inputText)).toBe(false);
  });
});
