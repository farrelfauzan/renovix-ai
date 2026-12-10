import { toAuditSettingValue } from "./to-audit-setting-value";

describe("toAuditSettingValue (RNX-35)", () => {
  it("a list becomes its JSON text; a number, a boolean and null stay as they are", () => {
    expect(toAuditSettingValue(["user-1", "user-2"])).toBe('["user-1","user-2"]');
    expect(toAuditSettingValue([])).toBe("[]");
    expect(toAuditSettingValue(100)).toBe(100);
    expect(toAuditSettingValue(true)).toBe(true);
    expect(toAuditSettingValue(null)).toBeNull();
  });

  it("an object (RNX-471's bank details) becomes its JSON text", () => {
    const inputValue = { bankName: "BCA", accountNumber: "123", accountHolder: "PT Example", paymentInstructions: "Transfer, then email us.", invoiceContactLine: "billing@example.com" };
    expect(toAuditSettingValue(inputValue)).toBe(JSON.stringify(inputValue));
  });
});
