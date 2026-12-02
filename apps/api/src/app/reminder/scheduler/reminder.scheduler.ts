import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { ReminderService } from "../service/reminder.service";
import { ModelRegistryService } from "../../config/model-registry.service";
import { AgentToolService } from "../../agent/service/agent-tool.service";
import { AgentMemoryService } from "../../agent/service/agent-memory.service";
import { AgentRunMeterService } from "../../agent/service/agent-run-meter.service";
import { AgentRunPolicyService } from "../../agent/service/agent-run-policy.service";
import type { RunScope } from "../../agent/types/run-scope";
import { budgetStopMessage } from "../../agent/utils/budget-stop-message";
import type { AgentRunBudget } from "../../agent/types/agent-run-budget";
import type { ChatMessage, ChatRequest } from "../../providers/provider.interface";
import type { ChatLoopMessage } from "../../chat-engine/types/chat-loop-message";
import type { ReminderToolLoop } from "../types/reminder-tool-loop";
import type { DueReminder } from "../types/due-reminder";
import type { ChatModelReply } from "../../chat-engine/types/chat-model-reply";
import { readErrorMessage } from "../../../common/utils/read-error-message";
import { createMcpRunSession } from "../../agent/utils/create-mcp-run-session";
import { RemindersTableMissingException } from "../errors/reminders-table-missing.exception";
import { ReminderRoomService } from "../service/reminder-room.service";
import { REMINDER_MAX_TOOL_ITERATIONS } from "../config/reminder-max-tool-iterations";
import { REMINDER_MAX_STEPS_MESSAGE } from "../config/reminder-max-steps-message";
import { TOOL_RESULT_MAX_CHARS } from "../../agent/config/tool-result-max-chars";

@Injectable()
export class ReminderScheduler {
  private readonly logger = new Logger(ReminderScheduler.name);
  private processing = false;

  constructor(
    private readonly reminderService: ReminderService,
    private readonly room: ReminderRoomService,
    private readonly registry: ModelRegistryService,
    private readonly toolService: AgentToolService,
    private readonly memoryService: AgentMemoryService,
    private readonly meter: AgentRunMeterService,
    private readonly policy: AgentRunPolicyService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async processReminders() {
    if (this.processing) return;
    this.processing = true;

    try {
      const dueReminders = await this.reminderService.getDueReminders();

      if (dueReminders.length > 0) {
        this.logger.log(
          `[processReminders] Found ${dueReminders.length} due reminders`,
        );
      }

      for (const reminder of dueReminders) {
        try {
          await this.fireReminder(reminder);
        } catch (err: unknown) {
          const failures = reminder.consecutiveFailures + 1;
          const message = readErrorMessage(err);
          await this.reminderService.markFailed(
            reminder.id,
            typeof message === "string" ? message : undefined,
            failures,
          );
          this.logger.error(
            `[processReminders] Reminder ${reminder.id} failed (attempt ${failures}): ${message}`,
          );
        }
      }
    } catch (err: unknown) {
      if (err instanceof RemindersTableMissingException) {
        this.logger.warn(
          "[processReminders] Reminders table not found. Skipping scheduler until reminder migration is applied.",
        );
        return;
      }
      this.logger.error(
        `[processReminders] Scheduler error: ${readErrorMessage(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
    } finally {
      this.processing = false;
    }
  }

  /**
   * One due reminder. RNX-119: the run policy and the subscription gate (D192) are checked at fire time for the
   * reminder's owner, who runs and pays. A refused fire is skipped: no run, nothing charged, a log line without the
   * reminder's content, and the next fire time is set (not counted as a failure, so no retry loop).
   */
  private async fireReminder(reminder: DueReminder): Promise<void> {
    const decision = await this.policy.decideRun(reminder.agent, reminder.userId);
    if (!decision.allowed) {
      await this.reminderService.markSkipped(reminder.id, reminder.cronExpression, reminder.timezone);
      this.logger.warn(`[processReminders] Skipped reminder ${reminder.id}: ${decision.reason}`);
      return;
    }
    await this.executeReminder(reminder, decision.scope);
    await this.reminderService.markExecuted(
      reminder.id,
      reminder.cronExpression,
      reminder.timezone,
    );
    this.logger.log(
      `[processReminders] Executed reminder ${reminder.id} (${reminder.description || reminder.prompt.slice(0, 50)})`,
    );
  }

  private async executeReminder(reminder: DueReminder, scope: RunScope) {
    const agent = reminder.agent;

    // Resolve model
    const modelEntry = await this.registry.resolveModel(agent.model);
    if (!modelEntry) {
      throw new Error(`Model "${agent.model}" is not available`);
    }
    const connection = await this.registry.resolveConnection(modelEntry.slug);

    // Get the chat room
    const chatRoom = await this.room.findChatRoom(reminder.chatRoomId);
    if (!chatRoom) {
      throw new Error(`Chat room ${reminder.chatRoomId} not found`);
    }

    // Get recent history for context
    const history = await this.room.listRecentMessages(chatRoom.id, agent.id);
    history.reverse();

    // Build system prompt
    let systemContent = agent.systemPrompt || "You are a helpful assistant.";

    // Inject workspace memories (RNX-119, R17: none for a run outside the workspace)
    const memoryContext = await this.memoryService.getWorkspaceMemoryContext(
      agent.id,
      scope,
      reminder.channelId,
    );
    if (memoryContext) {
      systemContent += `\n\n## Workspace Memory\nHere are important facts you should remember:\n${memoryContext}`;
    }

    systemContent += `\n\n## Context\nThis is a scheduled reminder execution. The user set up this reminder to receive this information automatically. Provide the requested information directly without asking for clarification.`;

    // Build messages
    const messages: ChatLoopMessage[] = [
      { role: "system", content: systemContent },
      ...history.map((m) => ({ role: m.role as ChatMessage["role"], content: m.content })),
      { role: "user", content: reminder.prompt },
    ];

    // Build tool schemas. RNX-217: the MCP connections are this run's own (mcpSession), closed on every path.
    const mcpSession = createMcpRunSession();
    try {
      const toolSchemas = await this.toolService.buildToolSchemasWithMcp(
        agent.tools,
        agent.id,
        reminder.userId,
        agent.workspaceId || undefined,
        { mcpSession },
      );

      // One run on the ledger (RX-22b), paid by the reminder's owner: a new runId, one reservation, a usage entry per
      // model call and a budget stop before each call (docs/credits.md section 13).
      const metered = await this.meter.meterRun(
        {
          runnerUserId: reminder.userId,
          workspaceId: agent.workspaceId || undefined,
          firstCall: {
            model: modelEntry.slug,
            connection,
            messages: messages as ChatMessage[],
            tools: toolSchemas,
            max_tokens: agent.maxTokens ?? 4096,
          },
          linkedAgents: [],
        },
        (meteredRun) =>
          this.runReminderLoop(
            { reminder, chatRoom, modelEntry, connection, messages, toolSchemas, mcpSession, scope },
            meteredRun,
          ),
      );
      if (metered.status === "completed") return;
      await this.room.saveMessage({
        chatRoomId: chatRoom.id,
        agentId: agent.id,
        role: "assistant",
        content: budgetStopMessage(metered.held),
        metadata: {
          source: "reminder",
          reminderId: reminder.id,
          scheduledAt: reminder.nextRunAt.toISOString(),
          error: "budget_stopped",
        },
      });
    } finally {
      await this.toolService.cleanupMcpConnections(mcpSession);
    }
  }

  /** The tool loop of one reminder run, every model call metered on the run (RX-22b). */
  private async runReminderLoop(
    loop: ReminderToolLoop,
    meteredRun: AgentRunBudget,
  ): Promise<void> {
    const { reminder, chatRoom, modelEntry, connection, messages, toolSchemas, mcpSession, scope } = loop;
    const agent = reminder.agent;

    // Execute LLM call with tool loop
    let iterations = 0;
    let totalTokens = 0;

    while (iterations < REMINDER_MAX_TOOL_ITERATIONS) {
      const callParams: ChatRequest = {
        model: modelEntry.slug,
        connection,
        messages: messages as ChatMessage[],
        temperature: agent.temperature,
        max_tokens: agent.maxTokens ?? 4096,
      };

      if (toolSchemas.length > 0) {
        callParams.tools = toolSchemas;
        callParams.tool_choice = "auto";
      }

      const metered = await this.meter.callModel(meteredRun, {
        agentId: agent.id,
        parentCallId: null,
        request: callParams,
      });
      const response = metered.response;

      const choice = response.choices?.[0];
      totalTokens += response.usage?.total_tokens || 0;

      if (!choice) break;
      const reply = choice.message as ChatModelReply;

      // Handle tool calls
      if (reply?.tool_calls && reply.tool_calls.length > 0) {
        messages.push(reply);

        for (const toolCall of reply.tool_calls) {
          try {
            const args = JSON.parse(toolCall.function.arguments);
            const result = await this.toolService.executeTool(
              toolCall.function.name,
              args,
              agent,
              mcpSession,
              scope,
              reminder.userId,
              reminder.channelId,
            );

            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content:
                result.length > TOOL_RESULT_MAX_CHARS
                  ? result.slice(0, TOOL_RESULT_MAX_CHARS) + "\n...[truncated]"
                  : result,
            });
          } catch (err: unknown) {
            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: `Error: ${readErrorMessage(err)}`,
            });
          }
        }

        iterations++;
        continue;
      }

      // Final response
      const content = reply?.content || "";

      if (content) {
        // Save user message (the reminder prompt) as context
        await this.room.saveMessage({
          chatRoomId: chatRoom.id,
          agentId: agent.id,
          role: "user",
          content: reminder.prompt,
          metadata: {
            source: "reminder",
            reminderId: reminder.id,
            scheduledAt: reminder.nextRunAt.toISOString(),
          },
        });

        // Save assistant response
        await this.room.saveMessage({
          chatRoomId: chatRoom.id,
          agentId: agent.id,
          role: "assistant",
          content,
          tokens: totalTokens,
          metadata: {
            source: "reminder",
            reminderId: reminder.id,
            scheduledAt: reminder.nextRunAt.toISOString(),
          },
        });
      }

      return;
    }

    // If we hit max iterations, save a fallback
    await this.room.saveMessage({
      chatRoomId: chatRoom.id,
      agentId: agent.id,
      role: "assistant",
      content: REMINDER_MAX_STEPS_MESSAGE,
      metadata: {
        source: "reminder",
        reminderId: reminder.id,
        scheduledAt: reminder.nextRunAt.toISOString(),
        error: "max_iterations",
      },
    });
  }
}
