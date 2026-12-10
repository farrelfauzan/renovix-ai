import { buildEnterpriseInvoiceKey } from "./build-enterprise-invoice-key";

describe("buildEnterpriseInvoiceKey (RNX-465)", () => {
  it("prefixes the invoice id with enterprise_invoice:", () => {
    const inputInvoiceId = "3f1c2a7e-0000-4000-8000-000000000001";

    const actual = buildEnterpriseInvoiceKey(inputInvoiceId);

    expect(actual).toBe("enterprise_invoice:3f1c2a7e-0000-4000-8000-000000000001");
  });
});
