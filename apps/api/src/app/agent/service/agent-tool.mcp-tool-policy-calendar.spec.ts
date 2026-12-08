import { AgentToolService } from "./agent-tool.service";
import { createMcpRunSession } from "../utils/create-mcp-run-session";
import type { McpConnection } from "../../mcp/types/mcp-connection";

// RNX-463: Calendar's manage-accounts tool is never offered or callable (it starts the package's OAuth listener inside
// the api and edits the run's token file); the other 12 Calendar tools still are. Unit tests: the Calendar server is a
// stubbed MCP client that lists all 13 tools of the package; nothing is started.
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

const CALENDAR = "google-calendar";
const REMOVED_TOOL = "manage-accounts";
const ALLOWED_TOOLS = [
  "list-calendars", "list-events", "search-events", "get-event", "list-colors", "create-event", "create-events",
  "update-event", "delete-event", "get-freebusy", "get-current-time", "respond-to-event",
];
const agent = { id: "agent-1", workspaceId: "ws-1" };

/** The service over stubs: user-1 has Calendar connected; its connection lists the 12 allowed tools and manage-accounts. */
function buildService() {
  const callTool = jest.fn(async () => ({ content: [{ type: "text", text: "ok" }] }));
  const listed = [...ALLOWED_TOOLS, REMOVED_TOOL];
  const connection = {
    serverId: `${CALENDAR}-user-1`,
    provider: CALENDAR,
    client: { listTools: async () => ({ tools: listed.map((name) => ({ name, inputSchema: { type: "object" } })) }), callTool },
    credentialDir: null,
  } as unknown as McpConnection;
  const mcpClient = { connect: jest.fn(async () => connection) };
  const mcpService = { buildConfigFromProvider: (provider: string) => ({ id: `${provider}-user-1`, name: provider }) };
  const mcpUsers = { getUserConnectedProviders: async () => new Map([[CALENDAR, {}]]) };
  const workspaces = { findDefaultFlag: async () => ({ isDefault: false }) };
  const unused = {} as never;
  const service = new AgentToolService(
    mcpClient as never, mcpService as never, mcpUsers as never, unused, unused, unused, unused, unused, workspaces as never, unused,
  );
  return { service, callTool, connection };
}

/** Builds the run's tools as an agent run does; returns the offered names and the run's session. */
async function offerTools(service: AgentToolService) {
  const mcpSession = createMcpRunSession();
  const schemas = await service.buildToolSchemasWithMcp([], agent.id, "user-1", agent.workspaceId, { mcpSession });
  return { offered: schemas.map((schema) => schema.function.name), mcpSession };
}

describe("RNX-463: the Calendar tool policy in an agent run (stubbed MCP client)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("AC 1: the built tool schemas leave out manage-accounts, which the server lists", async () => {
    const { service } = buildService();

    const { offered, mcpSession } = await offerTools(service);

    expect(offered).not.toContain(REMOVED_TOOL);
    expect([mcpSession.offeredToolNames.has(REMOVED_TOOL), mcpSession.toolConnections.has(REMOVED_TOOL)]).toEqual([false, false]);
  });

  it("AC 1: a manage-accounts call sent anyway is refused, callTool is never invoked, and the agent gets a tool error", async () => {
    const { service, callTool } = buildService();
    const { mcpSession } = await offerTools(service);

    const actualResult = await service.executeTool(REMOVED_TOOL, { action: "add", accountId: "x" }, agent, mcpSession, "inside");

    expect(actualResult).toContain(`Tool "${REMOVED_TOOL}" is not available`);
    expect(callTool).not.toHaveBeenCalled();
  });

  it("AC 1: the call-time check alone refuses manage-accounts (offered and mapped by a faulty offer step)", async () => {
    const { service, callTool, connection } = buildService();
    const mcpSession = createMcpRunSession();
    mcpSession.offeredToolNames.add(REMOVED_TOOL);
    mcpSession.toolConnections.set(REMOVED_TOOL, connection);

    const actualResult = await service.executeTool(REMOVED_TOOL, { action: "list" }, agent, mcpSession, "inside");

    expect(actualResult).toBe(`Error: tool "${REMOVED_TOOL}" was refused: the tool is not in the provider's tool policy. Nothing was sent.`);
    expect(callTool).not.toHaveBeenCalled();
  });

  it("AC 2: the other 12 Calendar tools are all offered", async () => {
    const { service } = buildService();

    const { offered } = await offerTools(service);

    expect(offered).toEqual(expect.arrayContaining(ALLOWED_TOOLS));
  });

  it.each(ALLOWED_TOOLS)("AC 2: %s is callable and reaches callTool with its arguments", async (toolName) => {
    const { service, callTool } = buildService();
    const { mcpSession } = await offerTools(service);
    const inputArgs = { calendarId: "primary" };

    const actualResult = await service.executeTool(toolName, inputArgs, agent, mcpSession, "inside");

    expect(actualResult).toBe("ok");
    expect(callTool).toHaveBeenCalledWith({ name: toolName, arguments: inputArgs });
  });
});
