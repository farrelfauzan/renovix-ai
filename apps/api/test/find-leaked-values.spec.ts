import { findLeakedValues } from "./find-leaked-values";

// RNX-476 AC1: the PII "not contains" checks of the enterprise-requests specs pass on a generated id that happens to
// contain a fragment of the fixture phone, and still catch the phone itself.
describe("findLeakedValues", () => {
  const inputPhone = "+62 812 0000 0000";
  const inputValues = ["Acme", "Dewi", inputPhone];

  it("finds nothing in ids that contain '812'", () => {
    const inputText = 'request 3f812a00-8120-4812-a812-000000000812 admin {"id":"812e0000-0000-4000-8000-000000000000"}';

    const actual = findLeakedValues(inputText, inputValues);

    expect(actual).toEqual([]);
  });

  it("finds the phone as typed and as digits only, and other values ignoring case", () => {
    expect(findLeakedValues(`contact ${inputPhone}`, inputValues)).toEqual([inputPhone]);
    expect(findLeakedValues("contact 6281200000000", inputValues)).toEqual([inputPhone]);
    expect(findLeakedValues("acme / DEWI", inputValues)).toEqual(["Acme", "Dewi"]);
  });
});
