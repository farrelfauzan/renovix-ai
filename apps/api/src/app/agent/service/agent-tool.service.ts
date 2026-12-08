import { Injectable, Logger } from "@nestjs/common";
import { McpClientService } from "../../mcp/service/mcp-client.service";
import { McpService } from "../../mcp/service/mcp.service";
import { McpUserService } from "../../mcp/service/mcp-user.service";
import { WebSearchService } from "../../mcp/service/web-search.service";
import { AgentMemoryService } from "./agent-memory.service";
import { DocumentService } from "../../document/service/document.service";
import { ChannelChatRoomRepository } from "../../channel/repository/channel-chat-room.repository";
import { ReminderRepository } from "../../reminder/repository/reminder.repository";
import { WorkspaceRepository } from "../../workspace/repository/workspace.repository";
import { UserRepository } from "../../auth/repository/user.repository";
import { CronExpressionParser } from "cron-parser";
import { executeCalculator } from "../utils/execute-calculator";
import { executeKnowledgeRetrieval } from "../utils/execute-knowledge-retrieval";
import { mcpToolToOpenAI } from "../../mcp/utils/mcp-tool-to-openai";
import { findMcpToolRefusal } from "../../mcp/utils/find-mcp-tool-refusal";
import type { McpToolSchema } from "../../mcp/service/mcp-client.service";
import type { McpConnection } from "../../mcp/types/mcp-connection";
import type { McpRunSession } from "../types/mcp-run-session";
import type { RunScope } from "../types/run-scope";
import type { ToolSchema } from "../types/tool-schema";
import type { AgentToolRef } from "../types/agent-tool-ref";
import type { ToolRunAgent } from "../types/tool-run-agent";
import type { ToolCallArguments } from "../types/tool-call-arguments";
import { readErrorMessage } from "../../../common/utils/read-error-message";
import { rememberOfferedTools } from "../utils/remember-offered-tools";
import { CALLED_AGENT_DOCUMENT_NOTE } from "../config/called-agent-document-note";

@Injectable()
export class AgentToolService {
  private readonly logger = new Logger(AgentToolService.name);

  private stripSchemaDescriptions(schema: unknown): void {
    if (!schema || typeof schema !== "object") return;

    const obj = schema as Record<string, unknown>;
    delete obj.description;

    for (const value of Object.values(obj)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          this.stripSchemaDescriptions(item);
        }
        continue;
      }

      this.stripSchemaDescriptions(value);
    }
  }

  constructor(
    private readonly mcpClient: McpClientService,
    private readonly mcpService: McpService,
    private readonly mcpUserService: McpUserService,
    private readonly webSearchService: WebSearchService,
    private readonly memoryService: AgentMemoryService,
    private readonly documentService: DocumentService,
    private readonly chatRooms: ChannelChatRoomRepository,
    private readonly reminders: ReminderRepository,
    private readonly workspaces: WorkspaceRepository,
    private readonly users: UserRepository,
  ) {}

  // ─── Built-in tool definitions (internal tools that need direct DB/process access) ───
  private readonly toolDefinitions: Record<string, ToolSchema> = {
    web_search: {
      type: "function",
      function: {
        name: "web_search",
        description: "Search the internet for current information",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The search query",
            },
            maxResults: {
              type: "number",
              description: "Optional maximum number of results to return (1-10)",
            },
          },
          required: ["query"],
        },
      },
    },
    calculator: {
      type: "function",
      function: {
        name: "calculator",
        description: "Evaluate a mathematical expression",
        parameters: {
          type: "object",
          properties: {
            expression: {
              type: "string",
              description: "The mathematical expression to evaluate",
            },
          },
          required: ["expression"],
        },
      },
    },
    knowledge_retrieval: {
      type: "function",
      function: {
        name: "knowledge_retrieval",
        description:
          "Search the agent's attached knowledge bases for relevant information",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The search query for knowledge retrieval",
            },
          },
          required: ["query"],
        },
      },
    },
    memory_store: {
      type: "function",
      function: {
        name: "memory_store",
        description:
          "Store an important fact about the user for future conversations",
        parameters: {
          type: "object",
          properties: {
            fact: {
              type: "string",
              description: "The fact to remember about the user",
            },
            type: {
              type: "string",
              enum: ["interest", "preference", "context"],
              description: "The type of memory",
            },
          },
          required: ["fact", "type"],
        },
      },
    },
    create_reminder: {
      type: "function",
      function: {
        name: "create_reminder",
        description:
          "Create a scheduled reminder that will automatically execute a prompt and send the response to the user at the specified time. Use this when the user asks to be reminded about something on a schedule.",
        parameters: {
          type: "object",
          properties: {
            prompt: {
              type: "string",
              description:
                "The instruction/question to execute on schedule (e.g., 'Give me a summary of my expenses')",
            },
            cronExpression: {
              type: "string",
              description:
                "Cron expression for the schedule (e.g., '0 8 * * *' for every day at 8 AM, '0 9 * * 1' for every Monday at 9 AM)",
            },
            description: {
              type: "string",
              description:
                "Short human-readable label for the reminder (e.g., 'Daily expense summary')",
            },
            timezone: {
              type: "string",
              description:
                "IANA timezone (e.g., 'Asia/Jakarta', 'America/New_York'). Defaults to the user's saved timezone if not specified.",
            },
          },
          required: ["prompt", "cronExpression"],
        },
      },
    },
    create_document: {
      type: "function",
      function: {
        name: "create_document",
        description:
          "Generate and export a document file (PDF, Word, or Excel) from markdown content. Use this ONLY when the user explicitly asks for a PDF, DOCX, or XLSX file. DO NOT use this tool if the user asks for Google Sheets, Google Docs, or other cloud services. If they ask for Google Sheets, reply in plain text that you can only generate XLSX files, which can be directly uploaded to Google Sheets with 100% fidelity.",
        parameters: {
          type: "object",
          properties: {
            content: {
              type: "string",
              description:
                "The full document content in Markdown format. Use proper headings (#, ##, ###), lists, tables, and formatting. Write complete, professional-quality content.",
            },
            format: {
              type: "string",
              enum: ["pdf", "docx", "xlsx"],
              description:
                "The output file format. Must be pdf, docx, or xlsx.",
            },
            filename: {
              type: "string",
              description:
                "Optional filename for the document (without extension)",
            },
          },
          required: ["content", "format"],
        },
      },
    },
  };

  /**
   * RNX-118: call one of the agents this agent may call (its links). Never from a tool row: offered only when the run
   * passes `injectCallAgent` (the agent has callable links and the runner is a member of its workspace).
   */
  private readonly callAgentTool: ToolSchema = {
    type: "function",
    function: {
      name: "call_agent",
      description: "Call another agent you are linked to and get its answer",
      parameters: {
        type: "object",
        properties: {
          agent: {
            type: "string",
            description: "The name or the id of the agent to call, from the callable agents list",
          },
          task: {
            type: "string",
            description: "The task for the agent",
          },
          context: {
            type: "string",
            description: "Optional context the agent needs for the task",
          },
        },
        required: ["agent", "task"],
      },
    },
  };

  buildToolSchemas(
    agentTools: readonly AgentToolRef[],
    options?: { injectCallAgent?: boolean },
  ): ToolSchema[] {
    const schemas: ToolSchema[] = [];

    for (const tool of agentTools) {
      const schema = this.toolDefinitions[tool.toolType];
      if (schema) {
        schemas.push(schema);
      }
    }

    // RNX-118: call_agent only for a run whose agent may call linked agents
    if (options?.injectCallAgent) {
      schemas.push(this.callAgentTool);
    }

    // Auto-inject create_document for all agents (core platform feature)
    if (!schemas.some((s) => s.function.name === "create_document")) {
      schemas.push(this.toolDefinitions["create_document"]);
    }

    return schemas;
  }

  /**
   * Build tool schemas including MCP tools from user's connected providers.
   * Connects to each provider using the executing user's credentials,
   * discovers tools, and merges them with built-in tools.
   * RNX-217: every connection opened goes into the run's own `options.mcpSession` (with the tool names it serves),
   * which the caller created before this call and closes with cleanupMcpConnections in a `finally`.
   */
  async buildToolSchemasWithMcp(
    agentTools: readonly AgentToolRef[],
    agentId: string,
    executingUserId: string | undefined,
    workspaceId: string | undefined,
    options: { injectCallAgent?: boolean; mcpSession: McpRunSession },
  ): Promise<ToolSchema[]> {
    // 1. Built-in tools
    const schemas = this.buildToolSchemas(agentTools, options);

    // RNX-276: record what this run was offered (also when MCP discovery below is skipped or fails).
    rememberOfferedTools(options?.mcpSession, schemas);

    // 2. Discover MCP tools from user's connected providers
    if (!executingUserId || !workspaceId || !(await this.isSharedWorkspace(workspaceId))) {
      this.logger.warn(
        `[buildToolSchemasWithMcp] Skipping MCP discovery: userId=${executingUserId ? "SET" : "MISSING"} workspaceId=${workspaceId ? "SET" : "MISSING"}`,
      );
      return schemas;
    }

    try {
      this.logger.debug(
        `[buildToolSchemasWithMcp] Discovering MCP tools for userId=${executingUserId} workspace=${workspaceId}`,
      );

      const userCredMap = await this.mcpUserService.getUserConnectedProviders(
        executingUserId,
        workspaceId,
      );

      this.logger.log(
        `[buildToolSchemasWithMcp] userId=${executingUserId} workspace=${workspaceId} foundProviders=${userCredMap.size}`,
      );

      if (userCredMap.size === 0) {
        this.logger.debug(
          `[buildToolSchemasWithMcp] No MCP providers connected for this user/workspace. Using only built-in tools (${schemas.length}).`,
        );
        return schemas;
      }

      for (const [provider, env] of userCredMap) {
        try {
          const config = this.mcpService.buildConfigFromProvider(
            provider,
            env,
            executingUserId,
          );
          if (!config) {
            this.logger.debug(
              `No registry entry for provider ${provider}, skipping`,
            );
            continue;
          }

          const connection = await this.mcpClient.connect(config);
          options.mcpSession.connections.push(connection);
          const { tools } = await connection.client.listTools();
          const mcpTools = tools as McpToolSchema[];

          this.logger.log(
            `[buildToolSchemasWithMcp] Connected to ${provider} (${config.id}), found ${mcpTools.length} tools`,
          );

          for (const tool of mcpTools) {
            // RNX-452: only the tools the provider's policy allows are offered (and mapped to this connection).
            if (findMcpToolRefusal({ provider, toolName: tool.name })) continue;
            const schema = mcpToolToOpenAI(tool);
            if (
              schema.function.description &&
              schema.function.description.length > 120
            ) {
              schema.function.description = schema.function.description.slice(
                0,
                120,
              );
            }
            this.stripSchemaDescriptions(schema.function.parameters);
            schemas.push(schema);
            options.mcpSession.toolConnections.set(tool.name, connection);
            options.mcpSession.offeredToolNames.add(tool.name);
          }
        } catch (err: unknown) {
          this.logger.warn(
            `Failed to connect MCP provider ${provider}: ${readErrorMessage(err)}`,
          );
        }
      }
    } catch (err: unknown) {
      this.logger.warn(
        `Failed to load MCP credentials for user ${executingUserId}: ${readErrorMessage(err)}`,
      );
    }

    return schemas;
  }

  /**
   * RNX-217: an MCP tool runs only on a connection of the calling run's own `mcpSession`. RNX-119: `scope` is the run
   * policy's answer for the run; a run outside the agent's workspace gets no workspace memory tool (R17).
   * RNX-276: a tool runs only when its name is among the tool schemas offered to this run
   * (`mcpSession.offeredToolNames`, filled by buildToolSchemasWithMcp): a built-in the run never offered
   * gets the "not available" text and nothing runs, whoever steered the model to call it. The 30 s
   * timeout timer is cleared when the tool finishes or fails, so no call leaves a pending timer.
   */
  async executeTool(
    toolName: string,
    args: unknown,
    agent: ToolRunAgent,
    mcpSession: McpRunSession,
    scope: RunScope,
    userId?: string,
    channelId?: string,
  ): Promise<string> {
    if (!mcpSession.offeredToolNames.has(toolName)) {
      this.logger.warn(
        `[executeTool] Refused "${toolName}" for agent ${agent?.id}: not offered to this run (RNX-276)`,
      );
      return `Tool "${toolName}" is not available. It may require an MCP integration to be connected.`;
    }

    // The model's arguments are parsed JSON: each built-in tool below uses the fields it reads, as before (an MCP tool gets them as they are).
    const toolArguments = args as ToolCallArguments;
    const timeout = 30000; // 30s timeout per tool
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const executeWithTimeout = async (): Promise<string> => {
      // Check if it's an MCP tool
      const mcpConnection = mcpSession.toolConnections.get(toolName);
      if (mcpConnection) {
        return this.executeMcpTool(mcpConnection, toolName, args as Record<string, unknown>);
      }

      // Built-in tools
      switch (toolName) {
        case "calculator":
          return executeCalculator(toolArguments);
        case "web_search":
          return this.executeWebSearch(toolArguments, userId, agent?.workspaceId);
        case "knowledge_retrieval":
          return executeKnowledgeRetrieval(toolArguments, agent);
        case "memory_store":
          return this.executeMemoryStore(toolArguments, agent, scope, userId, channelId);
        case "create_reminder":
          return this.executeCreateReminder(toolArguments, agent, userId, channelId);
        case "create_document":
          return this.executeCreateDocument(toolArguments, mcpSession);
        default:
          return `Tool "${toolName}" is not available. It may require an MCP integration to be connected.`;
      }
    };

    try {
      return await Promise.race([
        executeWithTimeout(),
        new Promise<string>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error("Tool execution timeout")),
            timeout,
          );
        }),
      ]);
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
  }

  /**
   * Execute a tool via MCP server. RNX-452: the call must pass the connection's provider tool policy first (the same
   * check that chose the offered tools); a refused call never reaches the server, is logged with the provider, tool
   * and reason only (no argument value), and the model gets the reason as a tool error.
   */
  private async executeMcpTool(
    connection: McpConnection,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const refusal = findMcpToolRefusal({ provider: connection.provider, toolName, args });
    if (refusal) {
      this.logger.warn(`[executeMcpTool] Refused MCP tool call (RNX-452): provider=${connection.provider} tool=${toolName} reason=${refusal}`);
      return `Error: tool "${toolName}" was refused: ${refusal}. Nothing was sent.`;
    }
    try {
      const result = await connection.client.callTool({ name: toolName, arguments: args });

      // MCP returns content as an array of content blocks
      if (result.content && Array.isArray(result.content)) {
        return result.content
          .map((block) => {
            if (block.type === "text") return block.text;
            if (block.type === "image") return `[Image: ${block.mimeType}]`;
            return JSON.stringify(block);
          })
          .join("\n");
      }

      return JSON.stringify(result);
    } catch (err: unknown) {
      this.logger.error(`MCP tool ${toolName} error: ${readErrorMessage(err)}`);
      return `Error executing ${toolName}: ${readErrorMessage(err)}`;
    }
  }

  /**
   * RNX-217: closes the connections of one run's session, and no other run's, concurrently; waits for all of them.
   * A connection that fails to close is logged by its server id only, and the others are still closed. The session
   * is emptied first, so a second call closes nothing.
   */
  async cleanupMcpConnections(mcpSession: McpRunSession): Promise<void> {
    const connections = mcpSession.connections.splice(0);
    mcpSession.toolConnections.clear();
    const results = await Promise.allSettled(connections.map((connection) => this.mcpClient.close(connection)));
    results.forEach((result, i) => {
      if (result.status === "rejected") this.logger.warn(`Failed to close MCP server ${connections[i].serverId}`);
    });
  }

  // ─── Tool Implementations ───

  private async executeWebSearch(
    args: { query: string; maxResults?: number },
    userId?: string,
    workspaceId?: string,
  ): Promise<string> {
    if (!userId || !workspaceId || !(await this.isSharedWorkspace(workspaceId))) {
      return "Web search is unavailable because user or workspace context is missing.";
    }

    try {
      return await this.webSearchService.search(
        userId,
        workspaceId,
        args.query,
        args.maxResults,
      );
    } catch (err: unknown) {
      return `Web search failed: ${readErrorMessage(err)}`;
    }
  }

  /** Stores a fact the model asked to remember. RNX-119 (R17): a run outside the workspace stores nothing. */
  private async executeMemoryStore(
    args: { fact: string; type: string },
    agent: ToolRunAgent,
    scope: RunScope,
    userId?: string,
    channelId?: string,
  ): Promise<string> {
    if (scope !== "inside") {
      this.logger.warn(`[memory_store] Refused for a run outside the workspace of agent ${agent.id}`);
      return "Memory is not available for this run.";
    }
    if (!userId) {
      this.logger.warn(
        `[memory_store] No userId provided for agent ${agent.id}`,
      );
      return `Memory store failed: user context unavailable.`;
    }
    try {
      this.logger.log(
        `[memory_store] Storing for agent=${agent.id} userId=${userId} channelId=${channelId ?? "null"} type=${args.type} fact="${(args.fact || "").slice(0, 80)}"`,
      );
      await this.memoryService.storeExplicit(
        agent.id,
        userId,
        args.fact,
        args.type || "context",
        scope,
        channelId,
      );
      return `Successfully stored memory: "${args.fact}" (type: ${args.type})`;
    } catch (err: unknown) {
      this.logger.error(`Memory store failed: ${readErrorMessage(err)}`, err instanceof Error ? err.stack : undefined);
      return `Failed to store memory: ${readErrorMessage(err)}`;
    }
  }

  /**
   * RNX-222: the generated document is kept on the calling run's own session, never on this shared service.
   * RNX-121b-1 (D351 8): in a called agent's run (`returnsDocumentsAsText`) no file is made: the document comes back as text.
   */
  private async executeCreateDocument(
    args: {
      content: string;
      format: string;
      filename?: string;
    },
    mcpSession: McpRunSession,
  ): Promise<string> {
    if (!args.content || !args.format) {
      return "Error: Both 'content' (markdown) and 'format' (pdf/docx/xlsx) are required.";
    }
    const validFormats = ["pdf", "docx", "xlsx"];
    if (!validFormats.includes(args.format)) {
      return `Error: Invalid format "${args.format}". Must be one of: pdf, docx, xlsx.`;
    }
    if (mcpSession.returnsDocumentsAsText) {
      return `${CALLED_AGENT_DOCUMENT_NOTE}\n\n${args.content}`;
    }
    try {
      const result = await this.documentService.generateWithStorage(
        args.content,
        args.format,
        args.filename,
      );
      mcpSession.document = result;
      const formatLabels: Record<string, string> = {
        pdf: "PDF",
        docx: "Word document",
        xlsx: "Excel spreadsheet",
      };
      return `Successfully generated ${formatLabels[args.format] || args.format} document: "${result.filename}". The file is ready for download.`;
    } catch (err: unknown) {
      this.logger.error(`[create_document] Failed: ${readErrorMessage(err)}`, err instanceof Error ? err.stack : undefined);
      return `Failed to generate document: ${readErrorMessage(err)}`;
    }
  }

  private async executeCreateReminder(
    args: {
      prompt: string;
      cronExpression: string;
      description?: string;
      timezone?: string;
    },
    agent: ToolRunAgent,
    userId?: string,
    channelId?: string,
  ): Promise<string> {
    if (!userId) {
      return "Error: Unable to create reminder — user context unavailable.";
    }
    if (!channelId) {
      return "Error: Unable to create reminder — channel context unavailable.";
    }
    if (!args.prompt || !args.cronExpression) {
      return "Error: Both 'prompt' and 'cronExpression' are required to create a reminder.";
    }

    // RNX-33: without a timezone, the user's saved one (the profile step); "UTC" when the user has none saved
    const timezone = args.timezone || (await this.users.findTimezone(userId))?.timezone || "UTC";
    // Validate cron expression
    let nextRunAt: Date;
    try {
      const interval = CronExpressionParser.parse(args.cronExpression, {
        tz: timezone,
      });
      nextRunAt = interval.next().toDate();
    } catch (err: unknown) {
      return `Error: Invalid cron expression "${args.cronExpression}". ${readErrorMessage(err)}`;
    }

    try {
      // Find or create chat room for this channel
      let chatRoom = await this.chatRooms.findChatRoomByName(
        channelId,
        "general",
      );
      if (!chatRoom) {
        chatRoom = await this.chatRooms.createChatRoom(channelId, "general");
      }

      const reminder = await this.reminders.createReminder(userId, {
        agentId: agent.id,
        channelId,
        chatRoomId: chatRoom.id,
        prompt: args.prompt,
        description: args.description || null,
        cronExpression: args.cronExpression,
        timezone,
        nextRunAt,
      });

      this.logger.log(
        `[create_reminder] Created reminder ${reminder.id} for user=${userId} agent=${agent.id} cron="${args.cronExpression}" tz=${timezone}`,
      );

      const nextRunFormatted = nextRunAt.toLocaleString("en-US", {
        timeZone: timezone,
      });

      return `Successfully created reminder "${args.description || args.prompt.slice(0, 50)}". Next execution: ${nextRunFormatted} (${timezone}). Reminder ID: ${reminder.id}`;
    } catch (err: unknown) {
      this.logger.error(`[create_reminder] Failed: ${readErrorMessage(err)}`, err instanceof Error ? err.stack : undefined);
      return `Failed to create reminder: ${readErrorMessage(err)}`;
    }
  }

  /**
   * False for the owner's default workspace (RNX-117, answer 1): an agent there gets no MCP discovery and no
   * web search, like an agent with no workspace before every agent had one.
   */
  private async isSharedWorkspace(workspaceId: string): Promise<boolean> {
    const workspace = await this.workspaces.findDefaultFlag(workspaceId);
    return !!workspace && !workspace.isDefault;
  }
}
