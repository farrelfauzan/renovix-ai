import { companyRightsOf } from "./company-rights-of";

// RNX-56 (D590, D591): the one company-role rule.
describe("companyRightsOf", () => {
  const inputCompany = { ownerUserId: "owner", secondAdminUserId: "second" };

  it("the owner may view usage, top up, transfer and manage the second admin", () => {
    expect(companyRightsOf(inputCompany, "owner")).toEqual({ viewUsage: true, topUp: true, transfer: true, manageSecondAdmin: true });
  });

  it("AC2: the second admin may top up and transfer, never view usage or manage the second admin", () => {
    expect(companyRightsOf(inputCompany, "second")).toEqual({ viewUsage: false, topUp: true, transfer: true, manageSecondAdmin: false });
  });

  it("anyone else may do none of these, also when the company has no second admin", () => {
    const none = { viewUsage: false, topUp: false, transfer: false, manageSecondAdmin: false };
    expect(companyRightsOf(inputCompany, "member")).toEqual(none);
    expect(companyRightsOf({ ownerUserId: "owner", secondAdminUserId: null }, "member")).toEqual(none);
  });
});
