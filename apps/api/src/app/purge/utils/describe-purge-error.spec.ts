import { describePurgeError } from "./describe-purge-error";

describe("RNX-127: describePurgeError", () => {
  const prismaLike = (code: unknown): Error => Object.assign(new Error("Raw query failed: Ana's secret note"), { name: "PrismaClientKnownRequestError", code });

  it.each([
    { name: "a Prisma error", input: prismaLike("P2010"), expected: "PrismaClientKnownRequestError P2010" },
    { name: "a code that is not a Prisma code", input: prismaLike("Ana's secret note"), expected: "PrismaClientKnownRequestError" },
    { name: "a plain Error", input: new RangeError("user ana@example.test"), expected: "RangeError" },
    { name: "a thrown string", input: "ana@example.test", expected: "string" },
    { name: "null", input: null, expected: "object" },
  ])("$name -> $expected (never the message)", ({ input, expected }) => {
    const actual = describePurgeError(input);

    expect(actual).toBe(expected);
  });
});
