import { findMcpToolRefusal } from "./find-mcp-tool-refusal";

const NOT_IN_POLICY = "the tool is not in the provider's tool policy";

describe("RNX-452: findMcpToolRefusal (the MCP tool policy, at offer and at call)", () => {
  it.each([
    ["google-gmail", "download_attachment"],
    ["google-gmail", "gmail_send"],
    ["google-gmail", "a_tool_a_new_version_adds"],
    ["google-gmail", "constructor"],
    ["google-calendar", "send_email"],
    ["github", "create_issue"],
    ["unknown-provider", "anything"],
  ])("refuses %s / %s: not in the provider's allowlist", (provider, toolName) => {
    expect(findMcpToolRefusal({ provider, toolName })).toBe(NOT_IN_POLICY);
  });

  it.each(["send_email", "draft_email"])("refuses %s with attachments, naming the field and not its value", (toolName) => {
    const actualReason = findMcpToolRefusal({ provider: "google-gmail", toolName, args: { to: ["x@example.com"], attachments: ["/proc/1/environ"] } });

    expect(actualReason).toBe('the argument "attachments" is not allowed');
  });

  it.each([
    ["google-gmail", "send_email", { to: ["x@example.com"], subject: "s", body: "b" }],
    ["google-gmail", "draft_email", { to: ["x@example.com"], subject: "s", body: "b", attachments: [] }],
    ["google-gmail", "search_emails", { query: "has:attachment" }],
    ["google-calendar", "list-events", { calendarId: "primary" }],
    ["google-sheets", "values_get", { spreadsheetId: "s", range: "A1" }],
    ["brave-search", "brave_web_search", { query: "q" }],
  ])("allows %s / %s", (provider, toolName, args) => {
    expect(findMcpToolRefusal({ provider, toolName, args })).toBeNull();
  });

  it("refuses google-calendar / manage-accounts (RNX-463)", () => {
    expect(findMcpToolRefusal({ provider: "google-calendar", toolName: "manage-accounts", args: { action: "list" } })).toBe(
      "the tool is not in the provider's tool policy",
    );
  });

  it("allows offering send_email (no arguments yet)", () => {
    expect(findMcpToolRefusal({ provider: "google-gmail", toolName: "send_email" })).toBeNull();
  });
});
