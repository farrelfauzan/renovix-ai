import { randomUUID } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { USAGE_GROUPINGS } from "../../admin-usage/config/usage-groupings";
import { UsageAggregatesService } from "../../admin-usage/service/usage-aggregates.service";
import { AgentRepository } from "../../agent/repository/agent.repository";
import { ChannelRepository } from "../../channel/repository/channel.repository";
import { ConversationRepository } from "../../chat/repository/conversation.repository";
import { KnowledgeBaseRepository } from "../../knowledge/repository/knowledge-base.repository";
import { S3Service } from "../../knowledge/service/s3.service";
import { UserMemoryRepository } from "../../memory/repository/user-memory.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { ReminderRepository } from "../../reminder/repository/reminder.repository";
import { WorkspaceMemoryRepository } from "../../workspace/repository/workspace-memory.repository";
import { WorkspaceRepository } from "../../workspace/repository/workspace.repository";
import type { PurgePage } from "../../../common/types/purge-page";
import type { PurgeModelCount } from "../types/purge-model-count";
import { PurgeTargetsService } from "./purge-targets.service";
import { SoftDeletePurgeService } from "./soft-delete-purge.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createAgent, createUser, createWorkspace } from "../../../../test/factories";
import { seedAccount, seedCall } from "../../../../test/usage-seed";
import { captureLogLines } from "../../../../test/capture-log-lines";

// RNX-127: the purge of soft-deleted rows past the 30-day window (decision 23), on the test database, with a fixed clock
// (`now` is a parameter) and a fake object storage (D490: no S3, no network, no credentials). Names and texts are made up.

const NOW = new Date("2026-12-04T03:00:00.000Z");
/** 30 days before NOW, written out: the tests must not take the window from the code they test. */
const CUTOFF = new Date("2026-11-04T03:00:00.000Z");
/** A day past the window: due. */
const DUE = new Date(CUTOFF.getTime() - 86_400_000);
/** The window minus one second: not due yet. */
const YOUNG = new Date(CUTOFF.getTime() + 1000);
/** How long, at most, one run's row transaction waits for the other run to reach a chosen point (AC6). */
const HOLD_MS = 2000;
const MODELS = ["Reminder", "UserMemory", "WorkspaceMemory", "Conversation", "KnowledgeBase", "Agent", "Channel", "Workspace"];

/** A soft-deletable model's row with no blocker: its table and how to create one deleted at `deletedAt` (null: live). */
type Fixture = { model: string; table: string; create: (deletedAt: Date | null) => Promise<string> };

describe("RNX-127: SoftDeletePurgeService (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: SoftDeletePurgeService;
  const deletedKeys: string[] = [];
  const fakeStorage = { deleteWithoutLog: jest.fn(async (key: string): Promise<void> => void deletedKeys.push(key)) };
  const providers = [SoftDeletePurgeService, PurgeTargetsService, UsageAggregatesService, { provide: S3Service, useValue: fakeStorage }];

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers }));
    service = moduleRef.get(SoftDeletePurgeService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    deletedKeys.length = 0;
    fakeStorage.deleteWithoutLog.mockClear();
    fakeStorage.deleteWithoutLog.mockImplementation(async (key: string) => void deletedKeys.push(key));
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  /** Whether a row with this value in this column exists, deleted or not (raw SQL: no default filter). */
  const countRows = async (table: string, column: string, value: string): Promise<number> => {
    const [row] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table}" WHERE "${column}" = $1`, value);
    return row.n;
  };
  const exists = async (table: string, id: string): Promise<boolean> => (await countRows(table, "id", id)) > 0;
  const countOf = (counts: PurgeModelCount[], model: string): PurgeModelCount | undefined => counts.find((c) => c.model === model);
  const runPurge = async (): Promise<PurgeModelCount[]> => {
    captureLogLines();
    return service.purgeDueRows(NOW);
  };

  const newUserId = async (): Promise<string> => (await createUser(prisma)).id;
  const newWorkspaceId = async (ownerId: string, deletedAt: Date | null = null): Promise<string> =>
    (await createWorkspace(prisma, { ownerId, deletedAt })).id;
  const newChannelId = async (userId: string, deletedAt: Date | null = null): Promise<string> =>
    (await prisma.channel.create({ data: { userId, name: "Ana's channel", deletedAt } })).id;
  const newRoomId = async (channelId: string): Promise<string> => (await prisma.channelChatRoom.create({ data: { channelId } })).id;
  const newAgentId = async (userId: string, workspaceId: string, deletedAt: Date | null = null): Promise<string> =>
    (await createAgent(prisma, { userId, workspaceId, deletedAt })).id;
  const newReminderId = async (r: { userId: string; agentId: string; channelId: string; chatRoomId: string; deletedAt?: Date | null }): Promise<string> =>
    (
      await prisma.reminder.create({
        data: { ...r, deletedAt: r.deletedAt ?? null, prompt: "Remind Ana about her trip", cronExpression: "0 8 * * *", nextRunAt: NOW },
      })
    ).id;
  const newChunkId = async (knowledgeBaseId: string, s3Key: string | null): Promise<string> =>
    (
      await prisma.knowledgeChunk.create({
        data: { knowledgeBaseId, content: "Ana's notes", tokenCount: 3, embeddingModel: "test-embedding", embeddedAt: NOW, metadata: s3Key ? { s3Key } : {} },
      })
    ).id;
  /** A reminder of a live agent in a live channel, with all its parents. */
  const newReminderWithParents = async (deletedAt: Date | null): Promise<string> => {
    const userId = await newUserId();
    const workspaceId = await newWorkspaceId(userId);
    const agentId = await newAgentId(userId, workspaceId);
    const channelId = await newChannelId(userId);
    return newReminderId({ userId, agentId, channelId, chatRoomId: await newRoomId(channelId), deletedAt });
  };

  /**
   * D492: a workspace deleted at `deletedAt` (null: live) with a channel (room, messages, reminders, an agent link), a member,
   * an invite, two agents that carry no due mark (one live with a tool, a run, reminders and a knowledge base link; one
   * deleted the window minus one second ago), two knowledge bases with a file each (one live, one recently deleted) and
   * two memories (one live, one recently deleted).
   */
  const newFullWorkspace = async (deletedAt: Date | null) => {
    const ownerId = await newUserId();
    const channelId = await newChannelId(ownerId);
    const workspaceId = (await createWorkspace(prisma, { ownerId, channelId, deletedAt })).id;
    await prisma.workspaceMember.create({ data: { workspaceId, userId: ownerId, role: "owner" } });
    await prisma.workspaceInvite.create({
      data: { workspaceId, email: "bo@example.test", emailNormalized: "bo@example.test", tokenHash: randomUUID(), expiresAt: NOW, invitedById: ownerId },
    });
    const chatRoomId = await newRoomId(channelId);
    const liveAgentId = await newAgentId(ownerId, workspaceId);
    const youngAgentId = await newAgentId(ownerId, workspaceId, YOUNG);
    await prisma.agentTool.create({ data: { agentId: liveAgentId, toolType: "web_search" } });
    const run = await prisma.agentRun.create({
      data: { agentId: liveAgentId, userId: ownerId, sessionId: "s-1", channelType: "web", messages: { create: [{ role: "user", content: "Hi" }] } },
    });
    await prisma.channelAgent.create({ data: { channelId, agentId: liveAgentId } });
    await prisma.channelMessage.createMany({ data: [1, 2].map((i) => ({ chatRoomId, agentId: liveAgentId, role: "user", content: `Ana ${i}` })) });
    await newReminderId({ userId: ownerId, agentId: liveAgentId, channelId, chatRoomId });
    await newReminderId({ userId: ownerId, agentId: youngAgentId, channelId, chatRoomId, deletedAt: YOUNG });
    const kbIds: string[] = [];
    const keys: string[] = [];
    for (const kbDeletedAt of [null, YOUNG]) {
      const kb = await prisma.knowledgeBase.create({ data: { workspaceId, userId: ownerId, name: "Team docs", deletedAt: kbDeletedAt } });
      keys.push(`knowledge/${ownerId}/${kb.id}/1-team.md`);
      await newChunkId(kb.id, keys[keys.length - 1]);
      await newChunkId(kb.id, null);
      kbIds.push(kb.id);
    }
    await prisma.agentKnowledgeBase.create({ data: { agentId: liveAgentId, knowledgeBaseId: kbIds[0] } });
    await prisma.workspaceMemory.createMany({ data: [{ workspaceId, type: "fact", content: "Team fact" }, { workspaceId, type: "fact", content: "Old", deletedAt: YOUNG }] });
    return { ownerId, workspaceId, channelId, chatRoomId, liveAgentId, runId: run.id, kbIds, keys: [...keys].sort() };
  };
  type FullWorkspace = Awaited<ReturnType<typeof newFullWorkspace>>;
  /** The number of rows of each part of a workspace made by `newFullWorkspace`, deleted or not. */
  const countWorkspaceRows = async (w: FullWorkspace) => ({
    workspace: await countRows("workspaces", "id", w.workspaceId),
    members: await countRows("workspace_members", "workspace_id", w.workspaceId),
    invites: await countRows("workspace_invites", "workspace_id", w.workspaceId),
    memories: await countRows("workspace_memories", "workspace_id", w.workspaceId),
    knowledgeBases: await countRows("knowledge_bases", "workspace_id", w.workspaceId),
    chunks: (await countRows("knowledge_chunks", "knowledgeBaseId", w.kbIds[0])) + (await countRows("knowledge_chunks", "knowledgeBaseId", w.kbIds[1])),
    knowledgeBaseLinks: await countRows("agent_knowledge_bases", "knowledge_base_id", w.kbIds[0]),
    agents: await countRows("agents", "workspace_id", w.workspaceId),
    tools: await countRows("agent_tools", "agentId", w.liveAgentId),
    runs: await countRows("agent_runs", "agentId", w.liveAgentId),
    runMessages: await countRows("agent_messages", "run_id", w.runId),
    channel: await countRows("channels", "id", w.channelId),
    rooms: await countRows("channel_chat_rooms", "channel_id", w.channelId),
    channelMessages: await countRows("channel_messages", "chat_room_id", w.chatRoomId),
    channelAgents: await countRows("channel_agents", "channel_id", w.channelId),
    reminders: await countRows("reminders", "channel_id", w.channelId),
  });
  const FULL_WORKSPACE_ROWS = {
    workspace: 1, members: 1, invites: 1, memories: 2, knowledgeBases: 2, chunks: 4, knowledgeBaseLinks: 1, agents: 2, tools: 1, runs: 1,
    runMessages: 1, channel: 1, rooms: 1, channelMessages: 2, channelAgents: 1, reminders: 2,
  };
  const NO_WORKSPACE_ROWS = Object.fromEntries(Object.keys(FULL_WORKSPACE_ROWS).map((part) => [part, 0]));
  /** A usage ledger entry naming this agent and run, and its model_call_costs row naming the workspace (no foreign keys). */
  const seedAgentUsage = async (w: FullWorkspace): Promise<void> => {
    const accountId = await seedAccount(prisma, { userId: w.ownerId, wallet: "paid" });
    const callId = `call-${randomUUID()}`;
    const at = "2026-11-20T10:00:00+07:00";
    await prisma.$executeRaw`
      INSERT INTO credit_ledger_entries (id, account_id, wallet, seq, type, amount, balance_after, member_user_id, request_id, call_id, run_id, agent_id,
        model_id, tier, rate_new, rate_cached, rate_out, tokens_new, tokens_cached, tokens_out, outcome, idempotency_key, created_at)
      VALUES (${randomUUID()}, ${accountId}, 'paid', 1, 'usage', -2.25, 0, ${w.ownerId}, ${`req-${callId}`}, ${callId}, ${w.runId}, ${w.liveAgentId},
        'fake/model', 'standard', 1, 1, 1, 200, 0, 80, 'completed', ${callId}, ${at}::timestamptz)`;
    await prisma.$executeRaw`
      INSERT INTO model_call_costs (id, call_id, provider_model_id, tokens_new, tokens_cached, tokens_out, cost_low_usd, cost_high_usd, wallet, workspace_id, tier, created_at)
      VALUES (${randomUUID()}, ${callId}, 'fake/model', 200, 0, 80, 0.003, 0.004, 'paid', ${w.workspaceId}, 'standard', ${at}::timestamptz)`;
  };
  /** The usage and profit sums of the seeded day and the ledger and cost rows that name this workspace's agent. */
  const usageSnapshot = async (w: FullWorkspace) => {
    const aggregates = moduleRef.get(UsageAggregatesService);
    return {
      usage: await aggregates.sumUsage("2026-11-20", "2026-11-20", USAGE_GROUPINGS.usage),
      profit: await aggregates.sumUsage("2026-11-20", "2026-11-20", USAGE_GROUPINGS.profit),
      agentLedger: await prisma.$queryRaw`SELECT count(*)::int AS n, sum(amount)::text AS total FROM credit_ledger_entries WHERE agent_id = ${w.liveAgentId}`,
      costRows: await prisma.modelCallCost.count({ where: { workspaceId: w.workspaceId } }),
    };
  };

  const fixtures = (): Fixture[] => [
    { model: "Reminder", table: "reminders", create: newReminderWithParents },
    {
      model: "UserMemory",
      table: "user_memories",
      create: async (deletedAt) => (await prisma.userMemory.create({ data: { userId: await newUserId(), type: "interest", content: "Ana likes hiking", deletedAt } })).id,
    },
    {
      model: "WorkspaceMemory",
      table: "workspace_memories",
      create: async (deletedAt) =>
        (await prisma.workspaceMemory.create({ data: { workspaceId: await newWorkspaceId(await newUserId()), type: "fact", content: "Team fact", deletedAt } })).id,
    },
    {
      model: "Conversation",
      table: "conversations",
      create: async (deletedAt) =>
        (
          await prisma.conversation.create({
            data: { userId: await newUserId(), model: "test-model", title: "Ana's trip", deletedAt, messages: { create: [{ role: "user", content: "Hi" }] } },
          })
        ).id,
    },
    {
      model: "KnowledgeBase",
      table: "knowledge_bases",
      create: async (deletedAt) => {
        const userId = await newUserId();
        const kb = await prisma.knowledgeBase.create({ data: { userId, name: "Ana's notes", deletedAt } });
        await newChunkId(kb.id, `knowledge/${userId}/${kb.id}/1-notes.md`);
        return kb.id;
      },
    },
    {
      model: "Agent",
      table: "agents",
      create: async (deletedAt) => {
        const userId = await newUserId();
        return newAgentId(userId, await newWorkspaceId(userId), deletedAt);
      },
    },
    { model: "Channel", table: "channels", create: async (deletedAt) => newChannelId(await newUserId(), deletedAt) },
    { model: "Workspace", table: "workspaces", create: async (deletedAt) => newWorkspaceId(await newUserId(), deletedAt) },
  ];

  describe("AC1: a row deleted more than the window ago is gone with its children (one test per model)", () => {
    it("Reminder: the reminder is gone; its agent, channel and room stay", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId));
      const channelId = await newChannelId(userId);
      const chatRoomId = await newRoomId(channelId);
      const reminderId = await newReminderId({ userId, agentId, channelId, chatRoomId, deletedAt: DUE });

      const actual = await runPurge();

      expect(await exists("reminders", reminderId)).toBe(false);
      expect([await exists("agents", agentId), await exists("channels", channelId), await exists("channel_chat_rooms", chatRoomId)]).toEqual([true, true, true]);
      expect(countOf(actual, "Reminder")).toEqual({ model: "Reminder", purged: 1, skipped: 0, failed: 0 });
    });

    it("UserMemory: the memory is gone; the user's live memory stays", async () => {
      const userId = await newUserId();
      const due = await prisma.userMemory.create({ data: { userId, type: "interest", content: "Ana likes hiking", deletedAt: DUE } });
      const live = await prisma.userMemory.create({ data: { userId, type: "interest", content: "Ana likes tea" } });

      const actual = await runPurge();

      expect([await exists("user_memories", due.id), await exists("user_memories", live.id)]).toEqual([false, true]);
      expect(countOf(actual, "UserMemory")?.purged).toBe(1);
    });

    it("WorkspaceMemory: the memory is gone; its workspace and the workspace's live memory stay", async () => {
      const workspaceId = await newWorkspaceId(await newUserId());
      const due = await prisma.workspaceMemory.create({ data: { workspaceId, type: "fact", content: "Old fact", deletedAt: DUE } });
      const live = await prisma.workspaceMemory.create({ data: { workspaceId, type: "fact", content: "Current fact" } });

      const actual = await runPurge();

      expect([await exists("workspace_memories", due.id), await exists("workspace_memories", live.id), await exists("workspaces", workspaceId)]).toEqual([false, true, true]);
      expect(countOf(actual, "WorkspaceMemory")?.purged).toBe(1);
    });

    it("Conversation: the conversation and all its 1205 messages are gone (messages deleted in batches of 1000)", async () => {
      const conversation = await prisma.conversation.create({ data: { userId: await newUserId(), model: "test-model", title: "Ana's trip", deletedAt: DUE } });
      await prisma.message.createMany({ data: Array.from({ length: 1205 }, (_, i) => ({ conversationId: conversation.id, role: "user", content: `message ${i}` })) });

      const actual = await runPurge();

      expect(await exists("conversations", conversation.id)).toBe(false);
      expect(await countRows("messages", "conversationId", conversation.id)).toBe(0);
      expect(countOf(actual, "Conversation")?.purged).toBe(1);
    });

    it("KnowledgeBase: its files are deleted first (each key once, chunks without a key have no file), then its chunks, agent links and row; the linked live agent stays", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId));
      const kb = await prisma.knowledgeBase.create({ data: { userId, name: "Ana's notes", deletedAt: DUE } });
      const keyA = `knowledge/${userId}/${kb.id}/1-a.md`;
      const keyB = `knowledge/${userId}/${kb.id}/2-b.md`;
      for (const key of [keyA, keyA, keyB, null]) await newChunkId(kb.id, key);
      await prisma.agentKnowledgeBase.create({ data: { agentId, knowledgeBaseId: kb.id } });
      const rowsAtDelete: number[] = [];
      fakeStorage.deleteWithoutLog.mockImplementation(async (key: string) => {
        deletedKeys.push(key);
        rowsAtDelete.push(await countRows("knowledge_chunks", "knowledgeBaseId", kb.id));
      });

      const actual = await runPurge();

      expect(deletedKeys).toEqual([keyA, keyB]);
      expect(rowsAtDelete).toEqual([4, 4]);
      expect(await exists("knowledge_bases", kb.id)).toBe(false);
      expect(await countRows("knowledge_chunks", "knowledgeBaseId", kb.id)).toBe(0);
      expect(await countRows("agent_knowledge_bases", "knowledge_base_id", kb.id)).toBe(0);
      expect(await exists("agents", agentId)).toBe(true);
      expect(countOf(actual, "KnowledgeBase")?.purged).toBe(1);
    });

    it("Agent: the agent, its tools, runs (with messages and hops), channel links and reminders are gone; the channel stays; its guardrail violation stays without the agent", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId), DUE);
      const channelId = await newChannelId(userId);
      const chatRoomId = await newRoomId(channelId);
      await prisma.agentTool.create({ data: { agentId, toolType: "web_search" } });
      const run = await prisma.agentRun.create({ data: { agentId, userId, sessionId: "s-1", channelType: "web", messages: { create: [{ role: "user", content: "Hi" }] } } });
      const hop = await prisma.agentRun.create({ data: { agentId, userId, sessionId: "s-1", channelType: "web", parentRunId: run.id, depth: 1 } });
      await prisma.channelAgent.create({ data: { channelId, agentId } });
      await newReminderId({ userId, agentId, channelId, chatRoomId });
      const violation = await prisma.guardrailViolation.create({ data: { userId, agentId, type: "prompt_injection", severity: "low", action: "warned" } });

      const actual = await runPurge();

      expect(await exists("agents", agentId)).toBe(false);
      for (const [table, column] of [["agent_tools", "agentId"], ["agent_runs", "agentId"], ["channel_agents", "agent_id"], ["reminders", "agent_id"]]) {
        expect(await countRows(table, column, agentId)).toBe(0);
      }
      expect([await exists("agent_runs", hop.id), await countRows("agent_messages", "run_id", run.id)]).toEqual([false, 0]);
      expect([await exists("channels", channelId), await exists("channel_chat_rooms", chatRoomId)]).toEqual([true, true]);
      expect(await prisma.guardrailViolation.findUnique({ where: { id: violation.id }, select: { agentId: true } })).toEqual({ agentId: null });
      expect(countOf(actual, "Agent")?.purged).toBe(1);
    });

    it("Channel: the channel, its rooms, room messages, agent links and reminders are gone; the live agent stays", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId));
      const channelId = await newChannelId(userId, DUE);
      const chatRoomId = await newRoomId(channelId);
      await prisma.channelMessage.createMany({ data: [1, 2, 3].map((i) => ({ chatRoomId, agentId, role: "user", content: `Ana ${i}` })) });
      await prisma.channelAgent.create({ data: { channelId, agentId } });
      await newReminderId({ userId, agentId, channelId, chatRoomId });

      const actual = await runPurge();

      expect(await exists("channels", channelId)).toBe(false);
      expect(await countRows("channel_chat_rooms", "channel_id", channelId)).toBe(0);
      expect(await countRows("channel_messages", "chat_room_id", chatRoomId)).toBe(0);
      expect(await countRows("channel_agents", "channel_id", channelId)).toBe(0);
      expect(await countRows("reminders", "channel_id", channelId)).toBe(0);
      expect(await exists("agents", agentId)).toBe(true);
      expect(countOf(actual, "Channel")?.purged).toBe(1);
    });

    it("Workspace (D492 63a): purged whole with its unmarked agents (reminders, runs, links), channel (reminders, messages), knowledge bases (files first) and memories; usage rows stay; a live workspace next to it stays whole", async () => {
      const due = await newFullWorkspace(DUE);
      const live = await newFullWorkspace(null);
      await seedAgentUsage(due);
      const expectedUsage = await usageSnapshot(due);
      const workspaceRowsAtDelete: number[] = [];
      fakeStorage.deleteWithoutLog.mockImplementation(async (key: string) => {
        deletedKeys.push(key);
        workspaceRowsAtDelete.push((await countWorkspaceRows(due)).chunks);
      });

      const actual = await runPurge();

      expect(deletedKeys).toEqual(due.keys);
      expect(workspaceRowsAtDelete).toEqual([4, 4]);
      expect(await countWorkspaceRows(due)).toEqual(NO_WORKSPACE_ROWS);
      expect(await countWorkspaceRows(live)).toEqual(FULL_WORKSPACE_ROWS);
      expect(await usageSnapshot(due)).toEqual(expectedUsage);
      expect(expectedUsage.agentLedger).toEqual([{ n: 1, total: "-2.250000" }]);
      expect(expectedUsage.costRows).toBe(1);
      expect(countOf(actual, "Workspace")).toEqual({ model: "Workspace", purged: 1, skipped: 0, failed: 0 });
    });
  });

  describe("RNX-392: a purged workspace's web search rows go with it", () => {
    const webSearchKeys = (workspaceId: string): string[] => [
      `web_search_policy:${workspaceId}`,
      `web_search_usage:${workspaceId}:user-a:2026-12-04`,
      `web_search_usage:${workspaceId}:user-a:2026-11-30`,
      `web_search_usage:${workspaceId}:user-b:2026-12-04`,
    ];
    const storedKeys = async (): Promise<Record<string, string>> =>
      Object.fromEntries((await prisma.appConfig.findMany({ orderBy: { key: "asc" } })).map((row) => [row.key, row.value]));

    it("AC1: a due workspace's policy and all its usage rows (today and earlier) are gone in the run; another workspace's rows and other app_configs rows are unchanged (AC5)", async () => {
      const due = await newFullWorkspace(DUE);
      const live = await newFullWorkspace(null);
      for (const key of [...webSearchKeys(due.workspaceId), ...webSearchKeys(live.workspaceId)]) await prisma.appConfig.create({ data: { key, value: "3" } });
      await prisma.appConfig.create({ data: { key: "price_refresh_alert_ratio", value: "0.25" } });
      const expected = Object.fromEntries([...webSearchKeys(live.workspaceId), "price_refresh_alert_ratio"].sort().map((key) => [key, key === "price_refresh_alert_ratio" ? "0.25" : "3"]));

      await runPurge();

      expect(await storedKeys()).toEqual(expected);
    });

    it("a failed workspace purge leaves its web search rows (they are deleted in the workspace's row transaction)", async () => {
      const due = await newFullWorkspace(DUE);
      for (const key of webSearchKeys(due.workspaceId)) await prisma.appConfig.create({ data: { key, value: "3" } });
      jest.spyOn(moduleRef.get(ChannelRepository), "purgeChannel").mockRejectedValue(new Error("channel delete failed"));

      const actual = await runPurge();

      expect(countOf(actual, "Workspace")?.failed).toBe(1);
      expect(Object.keys(await storedKeys())).toEqual([...webSearchKeys(due.workspaceId)].sort());
    });
  });

  describe("AC2: a row deleted less than the window ago, and a row not deleted, are unchanged", () => {
    it.each(MODELS)("%s: a row deleted the window minus one second ago and a live row both stay (no file deleted)", async (model) => {
      const fixture = fixtures().find((f) => f.model === model) as Fixture;
      const youngId = await fixture.create(YOUNG);
      const liveId = await fixture.create(null);

      const actual = await runPurge();

      expect([await exists(fixture.table, youngId), await exists(fixture.table, liveId)]).toEqual([true, true]);
      expect(countOf(actual, model)).toEqual({ model, purged: 0, skipped: 0, failed: 0 });
      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
    });

    it("Workspace (D492 63a): a workspace deleted the window minus one second ago, with all its children, is not touched and no file is deleted", async () => {
      const young = await newFullWorkspace(YOUNG);

      const actual = await runPurge();

      expect(await countWorkspaceRows(young)).toEqual(FULL_WORKSPACE_ROWS);
      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect(actual.every((c) => c.purged === 0 && c.skipped === 0 && c.failed === 0)).toBe(true);
    });

    it("the boundary: a row of each model deleted exactly the window ago is purged", async () => {
      const ids = await Promise.all(fixtures().map(async (f) => [f.table, await f.create(CUTOFF)] as const));

      const actual = await runPurge();

      for (const [table, id] of ids) expect(await exists(table, id)).toBe(false);
      expect(actual.map((c) => c.purged)).toEqual(MODELS.map(() => 1));
    });
  });

  describe("AC3: a deleted agent or channel with reminders is purged and its reminders are gone", () => {
    it("an agent with a live reminder and a recently deleted one (reminders.agent_id is RESTRICT)", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId), DUE);
      const channelId = await newChannelId(userId);
      const chatRoomId = await newRoomId(channelId);
      await newReminderId({ userId, agentId, channelId, chatRoomId });
      await newReminderId({ userId, agentId, channelId, chatRoomId, deletedAt: YOUNG });

      const actual = await runPurge();

      expect([await exists("agents", agentId), await countRows("reminders", "agent_id", agentId)]).toEqual([false, 0]);
      expect(countOf(actual, "Agent")).toEqual({ model: "Agent", purged: 1, skipped: 0, failed: 0 });
    });

    it("a channel with a live reminder of a live agent (reminders.channel_id is RESTRICT); the agent stays", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId));
      const channelId = await newChannelId(userId, DUE);
      await newReminderId({ userId, agentId, channelId, chatRoomId: await newRoomId(channelId) });

      const actual = await runPurge();

      expect([await exists("channels", channelId), await countRows("reminders", "channel_id", channelId), await exists("agents", agentId)]).toEqual([false, 0, true]);
      expect(countOf(actual, "Channel")).toEqual({ model: "Channel", purged: 1, skipped: 0, failed: 0 });
    });
  });

  describe("AC4: a purged agent's usage and transaction rows stay and the usage totals are unchanged", () => {
    it("ledger entries (agent_id, run_id), model call costs, reservations and usage logs stay; usage and profit sums are equal", async () => {
      const userId = await newUserId();
      const workspaceId = await newWorkspaceId(userId);
      const agentId = await newAgentId(userId, workspaceId, DUE);
      const run = await prisma.agentRun.create({ data: { agentId, userId, sessionId: "s-1", channelType: "web" } });
      const accountId = await seedAccount(prisma, { userId, wallet: "paid" });
      const at = "2026-11-20T10:00:00+07:00";
      const tokens = { new: 100, cached: 0, out: 50, reasoning: null };
      const cost = { lowUsd: "0.001", highUsd: "0.002", lowIdr: "16", highIdr: "33" };
      await seedCall(prisma, { accountId, wallet: "paid", memberUserId: userId, credits: "1.5", at, providerId: null, model: "fake/model", tier: "standard", workspaceId, tokens, cost });
      const callId = `call-${randomUUID()}`;
      await prisma.$executeRaw`
        INSERT INTO credit_ledger_entries (id, account_id, wallet, seq, type, amount, balance_after, member_user_id, request_id, call_id, run_id, agent_id,
          model_id, tier, rate_new, rate_cached, rate_out, tokens_new, tokens_cached, tokens_out, outcome, idempotency_key, created_at)
        VALUES (${randomUUID()}, ${accountId}, 'paid', (SELECT max(seq) + 1 FROM credit_ledger_entries WHERE account_id = ${accountId}), 'usage', -2.25, 0,
          ${userId}, ${`req-${callId}`}, ${callId}, ${run.id}, ${agentId}, 'fake/model', 'standard', 1, 1, 1, 200, 0, 80, 'completed', ${callId}, ${at}::timestamptz)`;
      await prisma.$executeRaw`
        INSERT INTO model_call_costs (id, call_id, provider_model_id, tokens_new, tokens_cached, tokens_out, cost_low_usd, cost_high_usd, wallet, workspace_id, tier, created_at)
        VALUES (${randomUUID()}, ${callId}, 'fake/model', 200, 0, 80, 0.003, 0.004, 'paid', ${workspaceId}, 'standard', ${at}::timestamptz)`;
      const reservation = await prisma.creditReservation.create({
        data: { accountId, wallet: "paid", requestId: `req-${callId}`, runId: run.id, amountHeld: "3", consumed: "2.25", status: "settled", expiresAt: NOW },
      });
      await prisma.usageLog.create({ data: { userId, model: "fake/model", inputTokens: 1, outputTokens: 1, cost: "0.1", latencyMs: 5, provider: "fake" } });
      const aggregates = moduleRef.get(UsageAggregatesService);
      const snapshot = async () => ({
        usage: await aggregates.sumUsage("2026-11-20", "2026-11-20", USAGE_GROUPINGS.usage),
        profit: await aggregates.sumUsage("2026-11-20", "2026-11-20", USAGE_GROUPINGS.profit),
        agentLedger: await prisma.$queryRaw`SELECT count(*)::int AS n, sum(amount)::text AS total FROM credit_ledger_entries WHERE agent_id = ${agentId}`,
        ledgerRows: await prisma.creditLedgerEntry.count(),
        costRows: await prisma.modelCallCost.count({ where: { workspaceId } }),
        reservation: await prisma.creditReservation.findUnique({ where: { id: reservation.id } }),
        usageLogs: await prisma.usageLog.count({ where: { userId } }),
      });
      const expected = await snapshot();

      const actual = await runPurge();

      expect(await exists("agents", agentId)).toBe(false);
      expect(countOf(actual, "Agent")?.purged).toBe(1);
      expect(await snapshot()).toEqual(expected);
      expect(expected.agentLedger).toEqual([{ n: 1, total: "-2.250000" }]);
      expect(expected.usage.length).toBeGreaterThan(0);
    });
  });

  describe("AC5: one row failing does not stop the others, and is logged without personal data", () => {
    it("a conversation whose message delete is refused is counted as failed and kept whole; the others are purged; no id, title, email or text is logged", async () => {
      const user = await createUser(prisma, { email: "ana.planted@example.test" });
      const failing = await prisma.conversation.create({
        data: { userId: user.id, model: "test-model", title: "Ana's private trip", deletedAt: DUE, messages: { create: [{ role: "user", content: "PLANTED secret text" }] } },
      });
      const others = await Promise.all([1, 2].map(() => prisma.conversation.create({ data: { userId: user.id, model: "test-model", deletedAt: DUE } })));
      const memory = await prisma.userMemory.create({ data: { userId: user.id, type: "interest", content: "x", deletedAt: DUE } });
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION rnx127_refuse_planted_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused delete of %', OLD.content; END $$`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER rnx127_refuse_planted_delete BEFORE DELETE ON messages FOR EACH ROW WHEN (OLD.content LIKE 'PLANTED%') EXECUTE FUNCTION rnx127_refuse_planted_delete()`,
      );
      try {
        const { lines } = captureLogLines();

        const actual = await service.purgeDueRows(NOW);

        expect(countOf(actual, "Conversation")).toEqual({ model: "Conversation", purged: 2, skipped: 0, failed: 1 });
        expect(countOf(actual, "UserMemory")?.purged).toBe(1);
        expect([await exists("conversations", failing.id), await countRows("messages", "conversationId", failing.id)]).toEqual([true, 1]);
        for (const other of others) expect(await exists("conversations", other.id)).toBe(false);
        expect(await exists("user_memories", memory.id)).toBe(false);
        const failureLines = lines.filter((line) => line.includes("row failed"));
        expect(failureLines).toHaveLength(1);
        expect(failureLines[0]).toMatch(/Soft-delete purge: one Conversation row failed \(\w+( P\d{4})?\)/);
        for (const secret of [failing.id, user.id, user.email, "Ana's private trip", "PLANTED", "secret text"]) {
          expect(lines.join("\n")).not.toContain(secret);
        }
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS rnx127_refuse_planted_delete ON messages`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS rnx127_refuse_planted_delete()`);
      }
    });
  });

  describe("AC6: two runs at the same time", () => {
    it("raise no error, purge each due row once in their totals, and delete no young or live row", async () => {
      const other = await createTestModule({ providers });
      try {
        const due: [string, string][] = [];
        const kept: [string, string][] = [];
        for (const fixture of fixtures()) {
          for (let i = 0; i < 6; i++) due.push([fixture.table, await fixture.create(DUE)]);
          for (const deletedAt of [YOUNG, null]) kept.push([fixture.table, await fixture.create(deletedAt)]);
        }
        captureLogLines();

        const [first, second] = await Promise.all([service.purgeDueRows(NOW), other.moduleRef.get(SoftDeletePurgeService).purgeDueRows(NOW)]);

        expect(MODELS.map((model) => (countOf(first, model)?.purged ?? 0) + (countOf(second, model)?.purged ?? 0))).toEqual(MODELS.map(() => 6));
        expect([...first, ...second].every((c) => c.failed === 0 && c.skipped === 0)).toBe(true);
        for (const [table, id] of due) expect(await exists(table, id)).toBe(false);
        for (const [table, id] of kept) expect(await exists(table, id)).toBe(true);
      } finally {
        await other.moduleRef.close();
      }
    });

    it("the purge lock: while one run's agent purge holds a due agent, the other run's purge of its due workspace waits, so they do not deadlock on the agent's reminder and nothing fails", async () => {
      const other = await createTestModule({ providers });
      try {
        const ownerId = await newUserId();
        const workspaceId = await newWorkspaceId(ownerId, DUE);
        const agentId = await newAgentId(ownerId, workspaceId, DUE);
        const channelId = await newChannelId(ownerId);
        const reminderId = await newReminderId({ userId: ownerId, agentId, channelId, chatRoomId: await newRoomId(channelId) });
        let markAgentHeld = (): void => undefined;
        const agentHeld = new Promise<void>((resolve) => (markAgentHeld = resolve));
        let markRemindersTaken = (): void => undefined;
        const remindersTaken = new Promise<void>((resolve) => (markRemindersTaken = resolve));
        const agents = moduleRef.get(AgentRepository);
        const lockAgent = agents.lockPurgeDueAgent.bind(agents);
        jest.spyOn(agents, "lockPurgeDueAgent").mockImplementation(async (id, cutoff, tx) => {
          const isHeld = await lockAgent(id, cutoff, tx);
          markAgentHeld();
          await Promise.race([remindersTaken, new Promise((resolve) => setTimeout(resolve, HOLD_MS))]);
          return isHeld;
        });
        const otherReminders = other.moduleRef.get(ReminderRepository);
        const deleteAgentReminders = otherReminders.deleteAgentReminders.bind(otherReminders);
        jest.spyOn(otherReminders, "deleteAgentReminders").mockImplementation(
          (id, tx) =>
            deleteAgentReminders(id, tx).then((deleted) => {
              markRemindersTaken();
              return deleted;
            }) as ReturnType<typeof deleteAgentReminders>,
        );
        const { lines } = captureLogLines();

        const firstRun = service.purgeDueRows(NOW);
        await agentHeld;
        const [first, second] = await Promise.all([firstRun, other.moduleRef.get(SoftDeletePurgeService).purgeDueRows(NOW)]);

        expect(lines.filter((line) => line.includes("row failed"))).toEqual([]);
        expect(["Agent", "Workspace"].map((model) => (countOf(first, model)?.purged ?? 0) + (countOf(second, model)?.purged ?? 0))).toEqual([1, 1]);
        expect([...first, ...second].every((c) => c.failed === 0 && c.skipped === 0)).toBe(true);
        expect([await exists("agents", agentId), await exists("workspaces", workspaceId), await exists("reminders", reminderId), await exists("channels", channelId)]).toEqual([false, false, false, true]);
      } finally {
        await other.moduleRef.close();
      }
    });
  });

  describe("a channel that a workspace has, and a workspace with a due agent", () => {
    it("a due channel that a workspace still has (workspaces.channel_id is RESTRICT) is skipped", async () => {
      const ownerId = await newUserId();
      const channelId = await newChannelId(ownerId, DUE);
      const workspace = await createWorkspace(prisma, { ownerId, channelId });

      const actual = await runPurge();

      expect([await exists("channels", channelId), await exists("workspaces", workspace.id)]).toEqual([true, true]);
      expect(countOf(actual, "Channel")).toEqual({ model: "Channel", purged: 0, skipped: 1, failed: 0 });
    });

    it("a due workspace whose only agent is due too: one run purges the agent, then the workspace", async () => {
      const ownerId = await newUserId();
      const workspaceId = await newWorkspaceId(ownerId, DUE);
      const agentId = await newAgentId(ownerId, workspaceId, DUE);

      const actual = await runPurge();

      expect([await exists("agents", agentId), await exists("workspaces", workspaceId)]).toEqual([false, false]);
      expect([countOf(actual, "Agent")?.purged, countOf(actual, "Workspace")?.purged]).toEqual([1, 1]);
    });
  });

  describe("a row restored after it was listed is never purged", () => {
    it("a conversation restored between the list and its row transaction stays with its messages", async () => {
      const conversation = await prisma.conversation.create({
        data: { userId: await newUserId(), model: "test-model", deletedAt: DUE, messages: { create: [{ role: "user", content: "Hi" }] } },
      });
      const list = ConversationRepository.prototype.listPurgeDueConversationIds;
      jest.spyOn(ConversationRepository.prototype, "listPurgeDueConversationIds").mockImplementation(function (this: ConversationRepository, page) {
        return list.call(this, page).then(async (rows) => {
          await prisma.$executeRaw`UPDATE conversations SET deleted_at = NULL WHERE id = ${conversation.id}`;
          return rows;
        }) as ReturnType<typeof list>;
      });

      const actual = await runPurge();

      expect([await exists("conversations", conversation.id), await countRows("messages", "conversationId", conversation.id)]).toEqual([true, 1]);
      expect(countOf(actual, "Conversation")).toEqual({ model: "Conversation", purged: 0, skipped: 0, failed: 0 });
    });

    it("a knowledge base restored after it was listed keeps its files and rows (D490 iii)", async () => {
      const userId = await newUserId();
      const kb = await prisma.knowledgeBase.create({ data: { userId, name: "Ana's notes", deletedAt: DUE } });
      await newChunkId(kb.id, `knowledge/${userId}/${kb.id}/1-notes.md`);
      const list = KnowledgeBaseRepository.prototype.listPurgeDueKnowledgeBaseIds;
      jest.spyOn(KnowledgeBaseRepository.prototype, "listPurgeDueKnowledgeBaseIds").mockImplementation(function (this: KnowledgeBaseRepository, page) {
        return list.call(this, page).then(async (rows) => {
          await prisma.$executeRaw`UPDATE knowledge_bases SET deleted_at = NULL WHERE id = ${kb.id}`;
          return rows;
        }) as ReturnType<typeof list>;
      });

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect([await exists("knowledge_bases", kb.id), await countRows("knowledge_chunks", "knowledgeBaseId", kb.id)]).toEqual([true, 1]);
      expect(countOf(actual, "KnowledgeBase")?.purged).toBe(0);
    });

    /** The repository's purge list `list`, which clears deleted_at of this row of `table` right after the page is read, as a restore between the list and the row transaction would. */
    const restoringAfter = <F extends (page: PurgePage) => Promise<{ id: string }[]>>(list: F, table: string, id: string): F =>
      function (this: unknown, page: PurgePage) {
        return list.call(this, page).then(async (rows) => {
          await prisma.$executeRawUnsafe(`UPDATE "${table}" SET deleted_at = NULL WHERE id = $1`, id);
          return rows;
        });
      } as F;

    it("a reminder restored after it was listed stays (its agent and channel are live, so no other purge erases it)", async () => {
      const reminderId = await newReminderWithParents(DUE);
      const list = ReminderRepository.prototype.listPurgeDueReminderIds;
      jest.spyOn(ReminderRepository.prototype, "listPurgeDueReminderIds").mockImplementation(restoringAfter(list, "reminders", reminderId));

      const actual = await runPurge();

      expect(await exists("reminders", reminderId)).toBe(true);
      expect(countOf(actual, "Reminder")).toEqual({ model: "Reminder", purged: 0, skipped: 0, failed: 0 });
    });

    it("a user memory restored after it was listed stays", async () => {
      const memory = await prisma.userMemory.create({ data: { userId: await newUserId(), type: "interest", content: "Ana likes hiking", deletedAt: DUE } });
      const list = UserMemoryRepository.prototype.listPurgeDueMemoryIds;
      jest.spyOn(UserMemoryRepository.prototype, "listPurgeDueMemoryIds").mockImplementation(restoringAfter(list, "user_memories", memory.id));

      const actual = await runPurge();

      expect(await exists("user_memories", memory.id)).toBe(true);
      expect(countOf(actual, "UserMemory")).toEqual({ model: "UserMemory", purged: 0, skipped: 0, failed: 0 });
    });

    it("a workspace memory restored after it was listed stays", async () => {
      const memory = await prisma.workspaceMemory.create({ data: { workspaceId: await newWorkspaceId(await newUserId()), type: "fact", content: "Team fact", deletedAt: DUE } });
      const list = WorkspaceMemoryRepository.prototype.listPurgeDueWorkspaceMemoryIds;
      jest.spyOn(WorkspaceMemoryRepository.prototype, "listPurgeDueWorkspaceMemoryIds").mockImplementation(restoringAfter(list, "workspace_memories", memory.id));

      const actual = await runPurge();

      expect(await exists("workspace_memories", memory.id)).toBe(true);
      expect(countOf(actual, "WorkspaceMemory")).toEqual({ model: "WorkspaceMemory", purged: 0, skipped: 0, failed: 0 });
    });

    it("an agent (of a live workspace) restored after it was listed stays with its tool, run and reminder", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId), DUE);
      const channelId = await newChannelId(userId);
      await prisma.agentTool.create({ data: { agentId, toolType: "web_search" } });
      const run = await prisma.agentRun.create({ data: { agentId, userId, sessionId: "s-1", channelType: "web", messages: { create: [{ role: "user", content: "Hi" }] } } });
      await newReminderId({ userId, agentId, channelId, chatRoomId: await newRoomId(channelId) });
      const list = AgentRepository.prototype.listPurgeDueAgentIds;
      jest.spyOn(AgentRepository.prototype, "listPurgeDueAgentIds").mockImplementation(restoringAfter(list, "agents", agentId));

      const actual = await runPurge();

      expect(await exists("agents", agentId)).toBe(true);
      expect([await countRows("agent_tools", "agentId", agentId), await countRows("agent_runs", "agentId", agentId), await countRows("agent_messages", "run_id", run.id), await countRows("reminders", "agent_id", agentId)]).toEqual([1, 1, 1, 1]);
      expect(countOf(actual, "Agent")).toEqual({ model: "Agent", purged: 0, skipped: 0, failed: 0 });
    });

    it("a channel (of no workspace) restored after it was listed stays with its room, messages and reminder", async () => {
      const userId = await newUserId();
      const agentId = await newAgentId(userId, await newWorkspaceId(userId));
      const channelId = await newChannelId(userId, DUE);
      const chatRoomId = await newRoomId(channelId);
      await prisma.channelMessage.createMany({ data: [1, 2].map((i) => ({ chatRoomId, agentId, role: "user", content: `Ana ${i}` })) });
      await newReminderId({ userId, agentId, channelId, chatRoomId });
      const list = ChannelRepository.prototype.listPurgeDueChannelIds;
      jest.spyOn(ChannelRepository.prototype, "listPurgeDueChannelIds").mockImplementation(restoringAfter(list, "channels", channelId));

      const actual = await runPurge();

      expect(await exists("channels", channelId)).toBe(true);
      expect([await countRows("channel_chat_rooms", "channel_id", channelId), await countRows("channel_messages", "chat_room_id", chatRoomId), await countRows("reminders", "channel_id", channelId)]).toEqual([1, 2, 1]);
      expect(countOf(actual, "Channel")).toEqual({ model: "Channel", purged: 0, skipped: 0, failed: 0 });
    });

    it("a workspace restored after it was listed keeps its files (D490) and all its children", async () => {
      const restored = await newFullWorkspace(DUE);
      const list = WorkspaceRepository.prototype.listPurgeDueWorkspaceIds;
      jest.spyOn(WorkspaceRepository.prototype, "listPurgeDueWorkspaceIds").mockImplementation(restoringAfter(list, "workspaces", restored.workspaceId));

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect(await countWorkspaceRows(restored)).toEqual(FULL_WORKSPACE_ROWS);
      expect(countOf(actual, "Workspace")).toEqual({ model: "Workspace", purged: 0, skipped: 0, failed: 0 });
    });
  });

  describe("D490: knowledge files in object storage", () => {
    it("(ii, v) a storage failure leaves the knowledge base and its chunks, counts a failure and logs no key; the next run with storage working purges it", async () => {
      const userId = await newUserId();
      const kb = await prisma.knowledgeBase.create({ data: { userId, name: "Ana's notes", deletedAt: DUE } });
      const key = `knowledge/${userId}/${kb.id}/1-ana-medical.md`;
      await newChunkId(kb.id, key);
      fakeStorage.deleteWithoutLog.mockRejectedValueOnce(Object.assign(new Error(`Access Denied for ${key}`), { name: "AccessDenied" }));
      const { lines } = captureLogLines();

      const firstRun = await service.purgeDueRows(NOW);

      expect(countOf(firstRun, "KnowledgeBase")).toEqual({ model: "KnowledgeBase", purged: 0, skipped: 0, failed: 1 });
      expect([await exists("knowledge_bases", kb.id), await countRows("knowledge_chunks", "knowledgeBaseId", kb.id)]).toEqual([true, 1]);
      expect(lines.filter((line) => line.includes("row failed"))).toEqual([expect.stringContaining("Soft-delete purge: one KnowledgeBase row failed (AccessDenied)")]);
      for (const secret of [key, userId, kb.id, "ana-medical", "Access Denied"]) expect(lines.join("\n")).not.toContain(secret);

      const secondRun = await service.purgeDueRows(NOW);

      expect(countOf(secondRun, "KnowledgeBase")).toEqual({ model: "KnowledgeBase", purged: 1, skipped: 0, failed: 0 });
      expect(deletedKeys).toEqual([key]);
      expect(await exists("knowledge_bases", kb.id)).toBe(false);
    });

    it("a key already gone from storage (NoSuchKey) counts as deleted: the base is purged", async () => {
      const userId = await newUserId();
      const kb = await prisma.knowledgeBase.create({ data: { userId, name: "Ana's notes", deletedAt: DUE } });
      await newChunkId(kb.id, `knowledge/${userId}/${kb.id}/1-notes.md`);
      fakeStorage.deleteWithoutLog.mockRejectedValueOnce(Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" }));

      const actual = await runPurge();

      expect(countOf(actual, "KnowledgeBase")?.purged).toBe(1);
      expect(await exists("knowledge_bases", kb.id)).toBe(false);
    });

    it("(iv) a storage failure on a workspace file leaves the whole workspace and all its children for the next run, logged without key or message", async () => {
      const due = await newFullWorkspace(DUE);
      fakeStorage.deleteWithoutLog.mockRejectedValueOnce(Object.assign(new Error(`timeout on ${due.keys[0]}`), { name: "TimeoutError" }));
      const { lines } = captureLogLines();

      const actual = await service.purgeDueRows(NOW);

      expect(countOf(actual, "Workspace")).toEqual({ model: "Workspace", purged: 0, skipped: 0, failed: 1 });
      expect(await countWorkspaceRows(due)).toEqual(FULL_WORKSPACE_ROWS);
      expect(lines.filter((line) => line.includes("row failed"))).toEqual([expect.stringContaining("Soft-delete purge: one Workspace row failed (TimeoutError)")]);
      for (const secret of [...due.keys, due.ownerId, due.workspaceId, "timeout on"]) expect(lines.join("\n")).not.toContain(secret);
    });

    it("a due system knowledge base: its rows are purged, but its keys (the system sync's source files) are never deleted", async () => {
      const kb = await prisma.knowledgeBase.create({ data: { name: "System", isSystem: true, deletedAt: DUE } });
      await newChunkId(kb.id, "system-kb/guide.md");

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect(await exists("knowledge_bases", kb.id)).toBe(false);
      expect(countOf(actual, "KnowledgeBase")?.purged).toBe(1);
    });
  });

  describe("RNX-395: a purged channel's icon in object storage", () => {
    /** A due channel (of no workspace) with a room and this icon; `iconFor` gets the owner's id. */
    const newDueChannelWithIcon = async (iconFor: (ownerId: string) => string) => {
      const ownerId = await newUserId();
      const icon = iconFor(ownerId);
      const channelId = (await prisma.channel.create({ data: { userId: ownerId, name: "Ana's channel", icon, deletedAt: DUE } })).id;
      const chatRoomId = await newRoomId(channelId);
      return { ownerId, icon, channelId, chatRoomId };
    };
    /** Sets the icon of a workspace's channel (raw SQL: the channel may be deleted, and reads hide deleted channels). */
    const setChannelIcon = (channelId: string, icon: string) => prisma.$executeRaw`UPDATE channels SET icon = ${icon} WHERE id = ${channelId}`;

    it("AC1: a due channel's own icon is deleted once, before the channel's rows are erased", async () => {
      const due = await newDueChannelWithIcon((ownerId) => `channels/${ownerId}/icons/1764900000000.png`);
      const channelRowsAtDelete: boolean[] = [];
      fakeStorage.deleteWithoutLog.mockImplementation(async (key: string) => {
        deletedKeys.push(key);
        channelRowsAtDelete.push(await exists("channels", due.channelId));
      });

      const actual = await runPurge();

      expect(deletedKeys).toEqual([due.icon]);
      expect(channelRowsAtDelete).toEqual([true]);
      expect([await exists("channels", due.channelId), await countRows("channel_chat_rooms", "channel_id", due.channelId)]).toEqual([false, 0]);
      expect(countOf(actual, "Channel")).toEqual({ model: "Channel", purged: 1, skipped: 0, failed: 0 });
    });

    it("AC2: a purged workspace's channel icon is deleted with its knowledge files, before the rows", async () => {
      const due = await newFullWorkspace(DUE);
      const icon = `channels/${due.ownerId}/${due.channelId}/1764900000000.webp`;
      await setChannelIcon(due.channelId, icon);
      const channelRowsAtDelete: number[] = [];
      fakeStorage.deleteWithoutLog.mockImplementation(async (key: string) => {
        deletedKeys.push(key);
        channelRowsAtDelete.push(await countRows("channels", "id", due.channelId));
      });

      const actual = await runPurge();

      expect(deletedKeys).toEqual([...due.keys, icon]);
      expect(channelRowsAtDelete).toEqual([1, 1, 1]);
      expect(await countWorkspaceRows(due)).toEqual(NO_WORKSPACE_ROWS);
      expect(countOf(actual, "Workspace")).toEqual({ model: "Workspace", purged: 1, skipped: 0, failed: 0 });
    });

    it.each([
      ["another user's prefix", () => `channels/${randomUUID()}/icons/1764900000000.png`],
      ["an outside URL", () => "https://tracker.example/p.gif"],
      ["a key under the owner's prefix with ..", (ownerId: string) => `channels/${ownerId}/../${randomUUID()}/icons/1.png`],
      ["an emoji", () => "🚀"],
      ["an empty icon", () => ""],
    ])("AC3: a due channel whose icon is %s: no storage delete, and the channel is still purged", async (_label, iconFor) => {
      const due = await newDueChannelWithIcon(iconFor);

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect(await exists("channels", due.channelId)).toBe(false);
      expect(countOf(actual, "Channel")?.purged).toBe(1);
    });

    it("AC3: a purged workspace whose channel icon is another user's key: no storage delete for it, the workspace is still purged", async () => {
      const due = await newFullWorkspace(DUE);
      await setChannelIcon(due.channelId, `channels/${randomUUID()}/icons/1764900000000.png`);

      const actual = await runPurge();

      expect(deletedKeys).toEqual(due.keys);
      expect(countOf(actual, "Workspace")?.purged).toBe(1);
    });

    it.each([
      ["a live channel", null],
      ["a channel deleted recently (not due, so it can still be restored)", YOUNG],
    ])("a due channel whose own icon %s of the same owner still has: no storage delete, the other channel keeps it, and the due channel is purged", async (_label, otherDeletedAt) => {
      const due = await newDueChannelWithIcon((ownerId) => `channels/${ownerId}/icons/1764900000000.png`);
      const otherId = (await prisma.channel.create({ data: { userId: due.ownerId, name: "Other", icon: due.icon, deletedAt: otherDeletedAt } })).id;

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect([await exists("channels", due.channelId), await exists("channels", otherId)]).toEqual([false, true]);
      expect(countOf(actual, "Channel")?.purged).toBe(1);
    });

    it("two due channels of one owner sharing one icon: the file is deleted once, by the last of them, and both are purged", async () => {
      const due = await newDueChannelWithIcon((ownerId) => `channels/${ownerId}/icons/1764900000000.png`);
      await prisma.channel.create({ data: { userId: due.ownerId, name: "Copy", icon: due.icon, deletedAt: DUE } });

      const actual = await runPurge();

      expect(deletedKeys).toEqual([due.icon]);
      expect(countOf(actual, "Channel")?.purged).toBe(2);
    });

    it("a purged workspace whose channel icon another live channel of the owner still has: no storage delete for it", async () => {
      const due = await newFullWorkspace(DUE);
      const icon = `channels/${due.ownerId}/icons/1764900000000.png`;
      await setChannelIcon(due.channelId, icon);
      await prisma.channel.create({ data: { userId: due.ownerId, name: "Personal", icon } });

      const actual = await runPurge();

      expect(deletedKeys).toEqual(due.keys);
      expect(countOf(actual, "Workspace")?.purged).toBe(1);
    });

    it("a due channel that a workspace still has keeps its icon (its row purge is skipped; it goes with its workspace)", async () => {
      const ownerId = await newUserId();
      const channelId = (await prisma.channel.create({ data: { userId: ownerId, name: "Team", icon: `channels/${ownerId}/icons/1.png`, deletedAt: DUE } })).id;
      await createWorkspace(prisma, { ownerId, channelId });

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog).not.toHaveBeenCalled();
      expect(countOf(actual, "Channel")).toEqual({ model: "Channel", purged: 0, skipped: 1, failed: 0 });
    });

    it("AC4: a storage failure on the icon leaves the channel and its room, counts one failure logged without the key; the next run purges it", async () => {
      const due = await newDueChannelWithIcon((ownerId) => `channels/${ownerId}/icons/1764900000000-ana.png`);
      fakeStorage.deleteWithoutLog.mockRejectedValueOnce(Object.assign(new Error(`Access Denied for ${due.icon}`), { name: "AccessDenied" }));
      const { lines } = captureLogLines();

      const firstRun = await service.purgeDueRows(NOW);

      expect(countOf(firstRun, "Channel")).toEqual({ model: "Channel", purged: 0, skipped: 0, failed: 1 });
      expect([await exists("channels", due.channelId), await countRows("channel_chat_rooms", "channel_id", due.channelId)]).toEqual([true, 1]);
      expect(lines.filter((line) => line.includes("row failed"))).toEqual([expect.stringContaining("Soft-delete purge: one Channel row failed (AccessDenied)")]);
      for (const secret of [due.icon, due.ownerId, due.channelId, "1764900000000-ana", "Access Denied"]) expect(lines.join("\n")).not.toContain(secret);

      const secondRun = await service.purgeDueRows(NOW);

      expect(countOf(secondRun, "Channel")).toEqual({ model: "Channel", purged: 1, skipped: 0, failed: 0 });
      expect(deletedKeys).toEqual([due.icon]);
      expect(await exists("channels", due.channelId)).toBe(false);
    });

    it("AC4: an icon already gone from storage (NoSuchKey) counts as deleted: the channel is purged", async () => {
      const due = await newDueChannelWithIcon((ownerId) => `channels/${ownerId}/icons/1764900000000.png`);
      fakeStorage.deleteWithoutLog.mockRejectedValueOnce(Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" }));

      const actual = await runPurge();

      expect(fakeStorage.deleteWithoutLog.mock.calls).toEqual([[due.icon]]);
      expect(countOf(actual, "Channel")?.purged).toBe(1);
      expect(await exists("channels", due.channelId)).toBe(false);
    });

    it("AC4 (D504 86a): a storage failure on a workspace's channel icon leaves the whole workspace and all its children for the next run", async () => {
      const due = await newFullWorkspace(DUE);
      const icon = `channels/${due.ownerId}/${due.channelId}/1764900000000.png`;
      await setChannelIcon(due.channelId, icon);
      fakeStorage.deleteWithoutLog.mockImplementation(async (key: string) => {
        if (key === icon) throw Object.assign(new Error(`timeout on ${key}`), { name: "TimeoutError" });
        deletedKeys.push(key);
      });
      const { lines } = captureLogLines();

      const actual = await service.purgeDueRows(NOW);

      expect(countOf(actual, "Workspace")).toEqual({ model: "Workspace", purged: 0, skipped: 0, failed: 1 });
      expect(await countWorkspaceRows(due)).toEqual(FULL_WORKSPACE_ROWS);
      for (const secret of [icon, due.ownerId, due.channelId, "timeout on"]) expect(lines.join("\n")).not.toContain(secret);
    });
  });

  it("logs one line per run with the counts of every model, in purge order", async () => {
    await (fixtures()[0] as Fixture).create(DUE);
    const { lines } = captureLogLines();

    await service.purgeDueRows(NOW);

    const runLines = lines.filter((line) => line.includes("Soft-delete purge run:"));
    expect(runLines).toHaveLength(1);
    expect(runLines[0]).toContain(
      "Soft-delete purge run: Reminder purged=1 skipped=0 failed=0, UserMemory purged=0 skipped=0 failed=0, WorkspaceMemory purged=0 skipped=0 failed=0, " +
        "Conversation purged=0 skipped=0 failed=0, KnowledgeBase purged=0 skipped=0 failed=0, Agent purged=0 skipped=0 failed=0, " +
        "Channel purged=0 skipped=0 failed=0, Workspace purged=0 skipped=0 failed=0",
    );
  });
});
