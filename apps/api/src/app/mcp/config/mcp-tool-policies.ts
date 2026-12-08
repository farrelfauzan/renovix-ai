import type { McpToolPolicy } from "../types/mcp-tool-policy";

/**
 * RNX-452: the argument field through which Gmail's send_email and draft_email attach files. SendEmailSchema declares
 * it as `attachments: z.array(z.string())`, "List of file paths to attach to the email" (dist/index.js:147), and it is
 * the schema's only attachment field. The handler reads only the parsed object (dist/index.js:503; zod 3 drops every
 * key the schema does not declare) and attaches a file only from `attachments` (dist/index.js:369, dist/utl.js:102-111).
 */
const GMAIL_ATTACHMENT_FIELDS: readonly string[] = ["attachments"];

/**
 * RNX-452: the tool policy of each provider of the MCP registry (McpRegistryService), by provider id, checked by
 * findMcpToolRefusal when tools are offered to a model and again when one is called. It is an ALLOWLIST, not a
 * denylist: a tool is offered and callable only when its name is listed here, so a tool that a future version of a
 * package adds stays closed until it is reviewed and listed. A provider without an entry has no usable tool. The
 * names are the ones each pinned package lists (tools/list).
 *
 * Gmail (@gongrzhe/server-gmail-autoauth-mcp@1.1.11): download_attachment writes the attachment to any directory
 * and file name the model gives (dist/index.js:239-244, :944-975), so it is not listed. send_email and draft_email
 * read every path in `attachments` from the api's own disk and mail the file (dist/utl.js:102-111): a call that fills
 * it is refused, so a prompt-injected email cannot mail out /proc/1/environ.
 *
 * Calendar: manage-accounts is not listed (RNX-463): it starts the package's OAuth listener inside the api and edits
 * the run's token file; accounts are connected through Renovix's own flow.
 */
export const MCP_TOOL_POLICIES: ReadonlyMap<string, McpToolPolicy> = new Map<string, McpToolPolicy>([
  [
    "google-gmail",
    {
      tools: [
        "send_email",
        "draft_email",
        "read_email",
        "search_emails",
        "modify_email",
        "delete_email",
        "list_email_labels",
        "batch_modify_emails",
        "batch_delete_emails",
        "create_label",
        "update_label",
        "delete_label",
        "get_or_create_label",
        "create_filter",
        "list_filters",
        "get_filter",
        "delete_filter",
        "create_filter_from_template",
      ],
      emptyArguments: new Map([
        ["send_email", GMAIL_ATTACHMENT_FIELDS],
        ["draft_email", GMAIL_ATTACHMENT_FIELDS],
      ]),
    },
  ],
  [
    "google-calendar",
    {
      tools: [
        "list-calendars",
        "list-events",
        "search-events",
        "get-event",
        "list-colors",
        "create-event",
        "create-events",
        "update-event",
        "delete-event",
        "get-freebusy",
        "get-current-time",
        "respond-to-event",
      ],
      emptyArguments: new Map(),
    },
  ],
  [
    "google-sheets",
    {
      tools: [
        "spreadsheet_get",
        "spreadsheet_create",
        "values_get",
        "values_batch_get",
        "values_update",
        "values_batch_update",
        "values_append",
        "values_clear",
        "sheets_list",
        "sheet_add",
        "sheet_delete",
        "batch_update",
      ],
      emptyArguments: new Map(),
    },
  ],
  ["brave-search", { tools: ["brave_web_search", "brave_local_search"], emptyArguments: new Map() }],
]);
