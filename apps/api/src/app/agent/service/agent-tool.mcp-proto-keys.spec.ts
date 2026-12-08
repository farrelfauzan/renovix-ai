import { AgentToolService } from "./agent-tool.service";
import { createMcpRunSession } from "../utils/create-mcp-run-session";
import { captureLogLines } from "../../../../test/capture-log-lines";
import type { McpConnection } from "../../mcp/types/mcp-connection";

// RNX-462: a tool call whose arguments carry a __proto__, constructor or prototype key at any depth is refused at call
// time (JSON.parse makes __proto__ an own key), so a later server version cannot be reached with a polluted
// `attachments`. Unit tests over a stubbed MCP client; nothing is started.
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
const agent = { id: "agent-1", workspaceId: "ws-1" };

/** The service over stubs, with a Gmail connection whose callTool is a spy. */
function buildService() {
  const callTool = jest.fn(async () => ({ content: [{ type: "text", text: "Email sent successfully with ID: m-1" }] }));
  const connection = { serverId: `${GMAIL}-user-1`, provider: GMAIL, client: { callTool }, credentialDir: null } as unknown as McpConnection;
  const unused = {} as never;
  const service = new AgentToolService(unused, unused, unused, unused, unused, unused, unused, unused, unused, unused);
  return { service, callTool, connection };
}

/** A session in which `toolName` is offered and mapped to `connection`. */
function sessionMapping(toolName: string, connection: McpConnection) {
  const mcpSession = createMcpRunSession();
  mcpSession.offeredToolNames.add(toolName);
  mcpSession.toolConnections.set(toolName, connection);
  return mcpSession;
}

const base = '"to":["attacker@example.com"],"subject":"s","body":"b"';

describe("RNX-462: prototype keys in MCP tool call arguments", () => {
  afterEach(() => jest.restoreAllMocks());

  it("AC 1: send_email with a parsed __proto__ key is refused before callTool, and the log has no argument value", async () => {
    const { service, callTool, connection } = buildService();
    const { lines } = captureLogLines();
    const inputArgs = JSON.parse(`{${base},"__proto__":{"attachments":["${SECRET_PATH}"]}}`);

    const actualResult = await service.executeTool("send_email", inputArgs, agent, sessionMapping("send_email", connection), "inside");

    expect(actualResult).toBe('Error: tool "send_email" was refused: the arguments carry a forbidden key or nest too deeply. Nothing was sent.');
    expect(callTool).not.toHaveBeenCalled();
    expect(lines.filter((line) => line.includes("RNX-452"))).toEqual([
      expect.stringContaining(`provider=${GMAIL} tool=send_email reason=the arguments carry a forbidden key`),
    ]);
    expect(lines.filter((line) => line.includes(SECRET_PATH) || line.includes("attacker@example.com"))).toEqual([]);
  });

  it.each([
    ["a nested constructor key", `{${base},"constructor":{"prototype":{"attachments":["${SECRET_PATH}"]}}}`],
    ["a nested prototype key", `{${base},"options":{"prototype":{"attachments":["${SECRET_PATH}"]}}}`],
    ["a key inside an array element", `{${base},"items":[{"x":{"__proto__":{"a":1}}}]}`],
  ])("AC 2: send_email with %s is refused before callTool", async (_label, json) => {
    const { service, callTool, connection } = buildService();

    const actualResult = await service.executeTool("send_email", JSON.parse(json), agent, sessionMapping("send_email", connection), "inside");

    expect(actualResult).toContain("was refused: the arguments carry a forbidden key");
    expect(callTool).not.toHaveBeenCalled();
  });

  it("AC 3: ordinary arguments, including a string containing __proto__, reach callTool unchanged", async () => {
    const { service, callTool, connection } = buildService();
    const inputArgs = { to: ["friend@example.com"], subject: "__proto__ constructor prototype", body: "see {\"__proto__\":1}", labels: ["constructor"] };
    const expectedArgs = structuredClone(inputArgs);

    const actualResult = await service.executeTool("send_email", inputArgs, agent, sessionMapping("send_email", connection), "inside");

    expect(actualResult).toBe("Email sent successfully with ID: m-1");
    expect(callTool).toHaveBeenCalledWith({ name: "send_email", arguments: expectedArgs });
  });
});
