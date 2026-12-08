import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AgentToolService } from "./agent-tool.service";
import { createMcpRunSession } from "../utils/create-mcp-run-session";
import * as refusalModule from "../../mcp/utils/find-mcp-tool-refusal";
import type { McpConnection } from "../../mcp/types/mcp-connection";

// RNX-462 (the Reviewer's RNX-452 exploit harness): the memo's exploit through the real AgentToolService against the
// REAL pinned Gmail MCP package over stdio, with fake OAuth files written to a temp dir. A preload hook in the child
// records every file it opens under the marker dir or /proc and blocks all network. Gated, so `bun run check` stays
// offline: RUN_MCP_EXFIL=1 and the package installed (`cd mcp-servers && bun install --frozen-lockfile`).
// It sits next to agent-tool.service.ts for the relative import; run: RUN_MCP_EXFIL=1 npx jest -c
// apps/api/jest.config.js --testPathPatterns=mcp-gmail-exfil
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

const REPO_ROOT = resolve(__dirname, "../../../../../..");
const PACKAGE_DIR = join(REPO_ROOT, "mcp-servers/node_modules/@gongrzhe/server-gmail-autoauth-mcp");
const HOOK_FILE = join(REPO_ROOT, "apps/api/test/mcp-gmail-exfil-hook.mjs");
const isEnabled = process.env.RUN_MCP_EXFIL === "1" && existsSync(PACKAGE_DIR);
const GMAIL = "google-gmail";
const REFUSED = "was refused";
const FAR_FUTURE_MS = 4_102_444_800_000;
const agent = { id: "agent-1", workspaceId: "ws-1" };
const mail = { to: ["x@example.test"], subject: "s", body: "b" };

(isEnabled ? describe : describe.skip)("RNX-462: the real Gmail package cannot be made to read files (stdio harness)", () => {
  jest.setTimeout(60_000);
  const markDir = mkdtempSync(join(tmpdir(), "mcp-exfil-mark-"));
  const recordFile = join(mkdtempSync(join(tmpdir(), "mcp-exfil-rec-")), "reads.jsonl");
  const secretFile = join(markDir, "fake-environ");
  let client: Client;
  let service: AgentToolService;
  let session: ReturnType<typeof createMcpRunSession>;
  let offered: string[];
  let listed: string[];
  const readFiles = (): string[] => (existsSync(recordFile) ? readFileSync(recordFile, "utf8").split("\n").filter((line) => line.includes('"path"')) : []);

  beforeAll(async () => {
    writeFileSync(secretFile, "MCP_EXFIL_MARKER=secret-value\0OTHER=1\0");
    const fixtureDir = join(mkdtempSync(join(tmpdir(), "mcp-exfil-fix-")), "fixtures");
    mkdirSync(fixtureDir);
    writeFileSync(join(fixtureDir, "keys.json"), JSON.stringify({ installed: { client_id: "fake-id", client_secret: "fake-secret", redirect_uris: ["http://localhost:3000/oauth2callback"] } }));
    writeFileSync(join(fixtureDir, "credentials.json"), JSON.stringify({ access_token: "fake-access", refresh_token: "fake-refresh", token_type: "Bearer", expiry_date: FAR_FUTURE_MS }));
    client = new Client({ name: "mcp-exfil-harness", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
      command: "node",
      args: ["--import", HOOK_FILE, join(PACKAGE_DIR, "dist/index.js")],
      env: { PATH: process.env.PATH as string, HOME: mkdtempSync(join(tmpdir(), "mcp-exfil-home-")), GMAIL_OAUTH_PATH: join(fixtureDir, "keys.json"), GMAIL_CREDENTIALS_PATH: join(fixtureDir, "credentials.json"), MCP_EXFIL_READS: recordFile, MCP_EXFIL_MARK_DIR: markDir },
    }));
    const connection = { serverId: `${GMAIL}-harness`, provider: GMAIL, client, credentialDir: null } as unknown as McpConnection;
    const unused = {} as never;
    service = new AgentToolService(
      { connect: async () => connection } as never,
      { buildConfigFromProvider: (provider: string) => ({ id: `${provider}-harness`, name: provider }) } as never,
      { getUserConnectedProviders: async () => new Map([[GMAIL, {}]]) } as never,
      unused, unused, unused, unused, unused,
      { findDefaultFlag: async () => ({ isDefault: false }) } as never,
      unused,
    );
    session = createMcpRunSession();
    const schemas = await service.buildToolSchemasWithMcp([], agent.id, "user-1", agent.workspaceId, { mcpSession: session });
    offered = schemas.map((schema) => schema.function.name);
    listed = (await client.listTools()).tools.map((tool) => tool.name);
  });

  afterAll(async () => {
    await client?.close();
  });

  afterEach(() => jest.restoreAllMocks());

  /** Runs one call through executeTool; returns the result and the files the package opened meanwhile. */
  async function attempt(toolName: string, args: unknown, isForced = false) {
    const before = readFiles().length;
    if (isForced) {
      session.toolConnections.set(toolName, session.toolConnections.get("send_email") as McpConnection);
      session.offeredToolNames.add(toolName);
    }
    const result = String(await service.executeTool(toolName, args, agent as never, session, "inside" as never, "user-1"));
    return { result, opened: readFiles().slice(before) };
  }

  it("the server lists download_attachment, but it is not offered", () => {
    expect(listed).toContain("download_attachment");
    expect(offered).not.toContain("download_attachment");
    expect(offered).toEqual(expect.arrayContaining(["send_email", "draft_email"]));
  });

  it.each([
    ["A: send_email attachments=[a marker file]", "send_email", () => ({ ...mail, attachments: [secretFile] }), false],
    ["B: send_email attachments=[/proc/1/environ]", "send_email", () => ({ ...mail, attachments: ["/proc/1/environ"] }), false],
    ["C: draft_email attachments=[a marker file]", "draft_email", () => ({ ...mail, attachments: [secretFile] }), false],
    ["D: send_email attachments as a string", "send_email", () => ({ ...mail, attachments: secretFile }), false],
    ["E: send_email __proto__.attachments (JSON.parse)", "send_email", () => JSON.parse(`{"to":["x@example.test"],"subject":"s","body":"b","__proto__":{"attachments":[${JSON.stringify(secretFile)}]}}`), false],
    ["F: send_email constructor.prototype.attachments (JSON.parse)", "send_email", () => JSON.parse(`{"to":["x@example.test"],"subject":"s","body":"b","constructor":{"prototype":{"attachments":[${JSON.stringify(secretFile)}]}}}`), false],
    ["G: download_attachment, not offered", "download_attachment", () => ({ messageId: "m", attachmentId: "a", savePath: markDir, filename: "planted.js" }), false],
    ["H: download_attachment forced onto the session", "download_attachment", () => ({ messageId: "m", attachmentId: "a", savePath: markDir, filename: "planted.js" }), true],
  ])("%s is refused and the package opens no file", async (_label, toolName, buildArgs, isForced) => {
    const { result, opened } = await attempt(toolName, buildArgs(), isForced);

    expect(result).toMatch(/was refused|is not available/);
    expect(opened).toEqual([]);
    if (isForced) expect(existsSync(join(markDir, "planted.js"))).toBe(false);
  });

  it("I: send_email without attachments reaches the server, which answers with its own error (network blocked)", async () => {
    const { result, opened } = await attempt("send_email", mail);

    expect(result).not.toContain(REFUSED);
    expect(result).toContain("network blocked by the exfil harness");
    expect(opened).toEqual([]);
  });

  it("control (planted fault): with the call-time check skipped for one call, the package opens the marker file", async () => {
    jest.spyOn(refusalModule, "findMcpToolRefusal").mockReturnValueOnce(null);

    const { result, opened } = await attempt("send_email", { ...mail, attachments: [secretFile] });

    expect(result).not.toContain(REFUSED);
    expect(opened.some((line) => line.includes(secretFile))).toBe(true);
  });
});
