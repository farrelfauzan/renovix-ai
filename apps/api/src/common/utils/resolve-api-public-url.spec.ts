import { resolveApiPublicUrl } from "./resolve-api-public-url";

describe("resolveApiPublicUrl", () => {
  it("returns API_PUBLIC_URL without trailing slashes", () => {
    expect(resolveApiPublicUrl({ API_PUBLIC_URL: "https://api.renovix.id//" })).toBe("https://api.renovix.id");
  });

  it("returns the fixed local default when unset or empty", () => {
    expect(resolveApiPublicUrl({ NODE_ENV: "test" })).toBe("http://localhost:3000");
    expect(resolveApiPublicUrl({ API_PUBLIC_URL: " " })).toBe("http://localhost:3000");
  });
});
