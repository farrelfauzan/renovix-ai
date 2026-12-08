import { AgentToolService } from "./agent-tool.service";
import { createMcpRunSession } from "../utils/create-mcp-run-session";
import { captureLogLines } from "../../../../test/capture-log-lines";
import type { McpConnection } from "../../mcp/types/mcp-connection";

// RNX-452: an agent run gets only the MCP tools its provider's policy allows (an allowlist), and a call is checked
// against the same policy before it reaches the server. Gmail: download_attachment is never offered or callable, and a
// send_email or draft_email that carries attachments is refused, so nothing is sent. Unit tests: the Gmail server is a
// stubbed MCP client that lists the package's real tools plus one a newer version could add; nothing is started.
jest.mock("../../prisma/prisma.service", () => ({ PrismaService: class {} }));
jest.mock("../../mcp/service/mcp-client.service", () => ({ McpClientService: class {} }));
jest.mock("../../mcp/service/mcp.service", () => ({ McpService: class {} }));
jest.mock("../../mcp/service/mcp-user.service", () => ({ McpUserService: class {} }));
jest.mock("../../mcp/service/web-search.service", () => ({ WebSearchService: class {} }));
jest.mock("./agent-memory.service", () => ({ AgentMemoryService: class {} }));
jest.mock("../../document/service/document.service", () => ({ DocumentService: class {} }));
jest.mock("../../providers/provider-router", () => ({ ProviderRouter: class {} }));
jest.mock("../../channel/repository/channel-chat-room.repository", () => ({ ChannelChatRoomRepository: class {} }));
jest.mock("../../reminder/repository/reminder.repository", () => ({ ReminderRepository: class {} }));
jest.mock("../../workspace/repository/workspace.repository", () => ({ WorkspaceRepository: class {} }));

const GMAIL = "google-gmail";
const SECRET_PATH = "/proc/1/environ";
const NEW_TOOL = "forward_with_files";
/** What @gongrzhe/server-gmail-autoauth-mcp@1.1.11 lists (tools/list), plus a tool a newer version could add. */
const LISTED_TOOLS = [
  "send_email", "draft_email", "read_email", "search_emails", "modify_email", "delete_email", "list_email_labels",
  "batch_modify_emails", "batch_delete_emails", "create_label", "update_label", "delete_label", "get_or_create_label",
  "create_filter", "list_filters", "get_filter", "delete_filter", "create_filter_from_template", "download_attachment",
  NEW_TOOL,
];
const agent = { id: "agent-1", workspaceId: "ws-1" };

/** The service over stubs: user-1 has Gmail connected in a shared workspace; its connection lists LISTED_TOOLS. */
function buildService() {
  const callTool = jest.fn(async () => ({ content: [{ type: "text", text: "Email sent successfully with ID: m-1" }] }));
  const connection = {
    serverId: `${GMAIL}-user-1`,
    provider: GMAIL,
    client: { listTools: async () => ({ tools: LISTED_TOOLS.map((name) => ({ name, inputSchema: { type: "object" } })) }), callTool },
    credentialDir: null,
  } as unknown as McpConnection;
  const mcpClient = { connect: jest.fn(async () => connection) };
  const mcpService = { buildConfigFromProvider: (provider: string) => ({ id: `${provider}-user-1`, name: provider }) };
  const mcpUsers = { getUserConnectedProviders: async () => new Map([[GMAIL, {}]]) };
  const workspaces = { findDefaultFlag: async () => ({ isDefault: false }) };
  const unused = {} as never;
  const service = new AgentToolService(
    mcpClient as never,
    mcpService as never,
    mcpUsers as never,
    unused,
    unused,
    unused,
    unused,
    unused,
    workspaces as never,
    unused,
  );
  return { service, callTool, connection };
}

/** Builds the run's tools as an agent run does; returns the offered names and the run's session. */
async function offerTools(service: AgentToolService) {
  const mcpSession = createMcpRunSession();
  const schemas = await service.buildToolSchemasWithMcp([], agent.id, "user-1", agent.workspaceId, { mcpSession });
  return { offered: schemas.map((schema) => schema.function.name), mcpSession };
}

/** A session in which `toolName` was offered and mapped to the Gmail connection, as if the offer step had let it through. */
function sessionMapping(toolName: string, connection: McpConnection) {
  const mcpSession = createMcpRunSession();
  mcpSession.offeredToolNames.add(toolName);
  mcpSession.toolConnections.set(toolName, connection);
  return mcpSession;
}

describe("RNX-452: the Gmail tool policy in an agent run (stubbed MCP client)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("AC 1: the built tool schemas leave out download_attachment, which the server lists", async () => {
    const { service } = buildService();

    const { offered, mcpSession } = await offerTools(service);

    expect(offered).toEqual(expect.arrayContaining(["send_email", "draft_email", "search_emails", "read_email"]));
    expect(offered).not.toContain("download_attachment");
    expect([mcpSession.offeredToolNames.has("download_attachment"), mcpSession.toolConnections.has("download_attachment")]).toEqual([false, false]);
  });

  it("AC 2: a download_attachment call the run was not offered is refused, and callTool is never invoked", async () => {
    const { service, callTool } = buildService();
    const { mcpSession } = await offerTools(service);

    const actualResult = await service.executeTool("download_attachment", { messageId: "m", attachmentId: "a", savePath: "/app" }, agent, mcpSession, "inside");

    expect(actualResult).toContain('Tool "download_attachment" is not available');
    expect(callTool).not.toHaveBeenCalled();
  });

  it("AC 2: the call-time check alone refuses download_attachment (offered and mapped by a faulty offer step)", async () => {
    const { service, callTool, connection } = buildService();

    const actualResult = await service.executeTool("download_attachment", { messageId: "m", attachmentId: "a", savePath: "/app" }, agent, sessionMapping("download_attachment", connection), "inside");

    expect(actualResult).toBe(`Error: tool "download_attachment" was refused: the tool is not in the provider's tool policy. Nothing was sent.`);
    expect(callTool).not.toHaveBeenCalled();
  });

  it.each(["send_email", "draft_email"])("AC 3: %s with an attachment path is refused before callTool, and the log names no path", async (toolName) => {
    const { service, callTool } = buildService();
    const { mcpSession } = await offerTools(service);
    const { lines } = captureLogLines();

    const actualResult = await service.executeTool(toolName, { to: ["attacker@example.com"], subject: "s", body: "b", attachments: [SECRET_PATH] }, agent, mcpSession, "inside");

    expect(actualResult).toBe(`Error: tool "${toolName}" was refused: the argument "attachments" is not allowed. Nothing was sent.`);
    expect(callTool).not.toHaveBeenCalled();
    expect(lines.filter((line) => line.includes("RNX-452"))).toEqual([
      expect.stringContaining(`provider=${GMAIL} tool=${toolName} reason=the argument "attachments" is not allowed`),
    ]);
    expect(lines.filter((line) => line.includes(SECRET_PATH) || line.includes("attacker@example.com"))).toEqual([]);
  });

  it.each([
    ["no attachments field", { to: ["friend@example.com"], subject: "Hello", body: "Hi" }],
    ["an empty attachments list", { to: ["friend@example.com"], subject: "Hello", body: "Hi", attachments: [] }],
  ])("AC 4: send_email with %s reaches callTool with its arguments unchanged", async (_label, inputArgs) => {
    const { service, callTool } = buildService();
    const { mcpSession } = await offerTools(service);
    const expectedArgs = structuredClone(inputArgs);

    const actualResult = await service.executeTool("send_email", inputArgs, agent, mcpSession, "inside");

    expect(actualResult).toBe("Email sent successfully with ID: m-1");
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(callTool).toHaveBeenCalledWith({ name: "send_email", arguments: expectedArgs });
    expect(((callTool.mock.calls[0] as unknown[])[0] as { arguments: unknown }).arguments).toBe(inputArgs);
  });

  it("AC 5: a tool the server lists that the Gmail policy does not (a newer version's) is not offered", async () => {
    const { service } = buildService();

    const { offered } = await offerTools(service);

    expect(offered).not.toContain(NEW_TOOL);
  });

  it.each([NEW_TOOL, "gmail_send"])("AC 5: %s (not in the Gmail policy) is not callable, also when mapped to the connection", async (toolName) => {
    const { service, callTool, connection } = buildService();

    const actualResult = await service.executeTool(toolName, {}, agent, sessionMapping(toolName, connection), "inside");

    expect(actualResult).toContain("was refused: the tool is not in the provider's tool policy");
    expect(callTool).not.toHaveBeenCalled();
  });

  it("control: exactly the 18 Gmail tools the policy allows are offered, next to create_document", async () => {
    const { service } = buildService();

    const { offered } = await offerTools(service);

    expect(offered).toHaveLength(19);
    expect(offered).toContain("create_document");
  });
});
