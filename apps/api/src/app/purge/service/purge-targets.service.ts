import { Injectable } from "@nestjs/common";
import type { DbTransaction } from "../../prisma/db-transaction";
import { AgentKnowledgeBaseRepository } from "../../agent/repository/agent-knowledge-base.repository";
import { AgentRunRepository } from "../../agent/repository/agent-run.repository";
import { AgentRepository } from "../../agent/repository/agent.repository";
import { AppConfigRepository } from "../../config/repository/app-config.repository";
import { ChannelMessageRepository } from "../../channel/repository/channel-message.repository";
import { ChannelRepository } from "../../channel/repository/channel.repository";
import type { ChannelIconOwner } from "../../channel/types/channel-icon-owner";
import { isOwnedChannelIconKey } from "../../channel/utils/is-owned-channel-icon-key";
import { ConversationRepository } from "../../chat/repository/conversation.repository";
import { MessageRepository } from "../../chat/repository/message.repository";
import { KnowledgeBaseRepository } from "../../knowledge/repository/knowledge-base.repository";
import { KnowledgeChunkRepository } from "../../knowledge/repository/knowledge-chunk.repository";
import { S3Service } from "../../knowledge/service/s3.service";
import { UserMemoryRepository } from "../../memory/repository/user-memory.repository";
import { ReminderRepository } from "../../reminder/repository/reminder.repository";
import { WorkspaceMemoryRepository } from "../../workspace/repository/workspace-memory.repository";
import { WorkspaceRepository } from "../../workspace/repository/workspace.repository";
import { PURGE_FILE_PAGE_SIZE } from "../config/purge-file-page-size";
import { PURGE_PAGE_SIZE } from "../config/purge-page-size";
import type { PurgeOutcome } from "../types/purge-outcome";
import type { PurgeTarget } from "../types/purge-target";
import { deleteInBatches } from "../utils/delete-in-batches";
import { isMissingObjectError } from "../utils/is-missing-object-error";
import { purgedOrNotClaimed } from "../utils/purged-or-not-claimed";

/**
 * RNX-127: the soft-deletable models the purge erases and how each due row is erased. Every row is locked with its age
 * checked again (FOR UPDATE SKIP LOCKED, `deleted_at <= cutoff`) before anything of it is deleted, so a row restored, or
 * held by another transaction, after it was listed is left alone. Large child sets go in batches before the parent row.
 */
@Injectable()
export class PurgeTargetsService {
  /**
   * The models in purge order: a child model before the rows it points at (reminders before agents and channels, agents
   * before workspaces), so one run erases a due agent and then its due workspace. Adding or removing a model is one entry.
   * Provider is not purged (D490 60a).
   */
  readonly targets: readonly PurgeTarget[] = [
    {
      model: "Reminder",
      listDueIds: (page) => this.reminders.listPurgeDueReminderIds(page),
      purgeRow: async (id, cutoff, tx) => purgedOrNotClaimed(await this.reminders.deletePurgeDueReminder(id, cutoff, tx)),
    },
    {
      model: "UserMemory",
      listDueIds: (page) => this.userMemories.listPurgeDueMemoryIds(page),
      purgeRow: async (id, cutoff, tx) => purgedOrNotClaimed(await this.userMemories.deletePurgeDueMemory(id, cutoff, tx)),
    },
    {
      model: "WorkspaceMemory",
      listDueIds: (page) => this.workspaceMemories.listPurgeDueWorkspaceMemoryIds(page),
      purgeRow: async (id, cutoff, tx) => purgedOrNotClaimed(await this.workspaceMemories.deletePurgeDueWorkspaceMemory(id, cutoff, tx)),
    },
    {
      model: "Conversation",
      listDueIds: (page) => this.conversations.listPurgeDueConversationIds(page),
      purgeRow: (id, cutoff, tx) => this.purgeConversation(id, cutoff, tx),
    },
    {
      model: "KnowledgeBase",
      listDueIds: (page) => this.knowledgeBases.listPurgeDueKnowledgeBaseIds(page),
      deleteFiles: (id, cutoff) => this.deleteKnowledgeBaseFiles(id, cutoff),
      purgeRow: (id, cutoff, tx) => this.purgeKnowledgeBase(id, cutoff, tx),
    },
    {
      model: "Agent",
      listDueIds: (page) => this.agents.listPurgeDueAgentIds(page),
      purgeRow: (id, cutoff, tx) => this.purgeAgent(id, cutoff, tx),
    },
    {
      model: "Channel",
      listDueIds: (page) => this.channels.listPurgeDueChannelIds(page),
      deleteFiles: (id, cutoff) => this.deleteChannelIcon(id, cutoff),
      purgeRow: (id, cutoff, tx) => this.purgeChannel(id, cutoff, tx),
    },
    {
      model: "Workspace",
      listDueIds: (page) => this.workspaces.listPurgeDueWorkspaceIds(page),
      deleteFiles: (id, cutoff) => this.deleteWorkspaceFiles(id, cutoff),
      purgeRow: (id, cutoff, tx) => this.purgeWorkspace(id, cutoff, tx),
    },
  ];

  constructor(
    private readonly reminders: ReminderRepository,
    private readonly userMemories: UserMemoryRepository,
    private readonly workspaceMemories: WorkspaceMemoryRepository,
    private readonly conversations: ConversationRepository,
    private readonly messages: MessageRepository,
    private readonly knowledgeBases: KnowledgeBaseRepository,
    private readonly knowledgeChunks: KnowledgeChunkRepository,
    private readonly agentKnowledgeBases: AgentKnowledgeBaseRepository,
    private readonly agents: AgentRepository,
    private readonly agentRuns: AgentRunRepository,
    private readonly channels: ChannelRepository,
    private readonly channelMessages: ChannelMessageRepository,
    private readonly workspaces: WorkspaceRepository,
    private readonly storage: S3Service,
    private readonly appConfig: AppConfigRepository,
  ) {}

  /** D490: the files of a knowledge base that is still due, before its rows. */
  private async deleteKnowledgeBaseFiles(id: string, cutoff: Date): Promise<void> {
    if (!(await this.knowledgeBases.isPurgeDueKnowledgeBase(id, cutoff))) return;
    await this.deleteFiles((afterKey, limit) => this.knowledgeChunks.listKnowledgeBaseFileKeys(id, afterKey, limit));
  }

  /**
   * D490, D492: the files of all knowledge bases of a workspace that is still due, deleted or not, before its rows; then
   * its channel's icon (RNX-395, D504 86a), so an icon failure leaves the whole workspace for the next run.
   */
  private async deleteWorkspaceFiles(id: string, cutoff: Date): Promise<void> {
    if (!(await this.workspaces.isPurgeDueWorkspace(id, cutoff))) return;
    await this.deleteFiles((afterKey, limit) => this.knowledgeChunks.listWorkspaceFileKeys(id, afterKey, limit));
    const channel = await this.channels.findWorkspaceChannelIcon(id);
    if (channel) await this.deleteOwnedChannelIcon(channel);
  }

  /**
   * RNX-395 (D490): the icon of a channel that is still due and would be purged, before its rows. A channel a workspace
   * has is skipped by its row purge, so its icon stays too; it goes with its workspace.
   */
  private async deleteChannelIcon(id: string, cutoff: Date): Promise<void> {
    const channel = await this.channels.findPurgeDueChannelIcon(id, cutoff);
    if (!channel || (await this.workspaces.hasWorkspaceOfChannel(id))) return;
    await this.deleteOwnedChannelIcon(channel);
  }

  /**
   * RNX-395: deletes the icon file only when the key is under the channel owner's own prefix and no other channel of the
   * owner (deleted or not) still has it; any other value is left alone.
   */
  private async deleteOwnedChannelIcon(channel: ChannelIconOwner): Promise<void> {
    if (channel.icon === null || !isOwnedChannelIconKey(channel.icon, channel.userId)) return;
    if (await this.channels.isChannelIconUsedElsewhere(channel)) return;
    await this.deleteFile(channel.icon);
  }

  /**
   * Deletes each file `listKeys` names, a page of keys at a time (the chunks keep their keys until the row transaction,
   * so the next page starts after the last key read). The first failure is thrown; a key already gone counts as deleted.
   */
  private async deleteFiles(listKeys: (afterKey: string, limit: number) => Promise<{ key: string }[]>): Promise<void> {
    let afterKey = "";
    for (;;) {
      const page = await listKeys(afterKey, PURGE_FILE_PAGE_SIZE);
      for (const { key } of page) await this.deleteFile(key);
      if (page.length < PURGE_FILE_PAGE_SIZE) return;
      afterKey = page[page.length - 1].key;
    }
  }

  /** Deletes one stored file; nothing is logged (the key holds the user id and the file name). */
  private async deleteFile(key: string): Promise<void> {
    try {
      await this.storage.deleteWithoutLog(key);
    } catch (err) {
      if (!isMissingObjectError(err)) throw err;
    }
  }

  /** A conversation: its messages in batches, then the row. */
  private async purgeConversation(id: string, cutoff: Date, tx: DbTransaction): Promise<PurgeOutcome> {
    if (!(await this.conversations.lockPurgeDueConversation(id, cutoff, tx))) return "notClaimed";
    await deleteInBatches((limit) => this.messages.deleteConversationMessagesBatch(id, limit, tx));
    await this.conversations.purgeConversation(id, tx);
    return "purged";
  }

  /**
   * A knowledge base (its files are already deleted, D490): its agent links (RESTRICT, and part of the base's state:
   * RNX-145 keeps them for a restore), its chunks in batches, then the row.
   */
  private async purgeKnowledgeBase(id: string, cutoff: Date, tx: DbTransaction): Promise<PurgeOutcome> {
    if (!(await this.knowledgeBases.lockPurgeDueKnowledgeBase(id, cutoff, tx))) return "notClaimed";
    await this.agentKnowledgeBases.deleteKnowledgeBaseLinks(id, tx);
    await deleteInBatches((limit) => this.knowledgeChunks.deleteKnowledgeBaseChunksBatch(id, limit, tx));
    await this.knowledgeBases.purgeKnowledgeBase(id, tx);
    return "purged";
  }

  /** A due agent: erased with its children (`eraseAgent`). */
  private async purgeAgent(id: string, cutoff: Date, tx: DbTransaction): Promise<PurgeOutcome> {
    if (!(await this.agents.lockPurgeDueAgent(id, cutoff, tx))) return "notClaimed";
    await this.eraseAgent(id, tx);
    return "purged";
  }

  /** Erases an agent, whatever its own deleted_at: all its reminders (RESTRICT, named by the ticket), its runs in batches, then the row (the rest cascades). */
  private async eraseAgent(id: string, tx: DbTransaction): Promise<void> {
    await this.reminders.deleteAgentReminders(id, tx);
    await deleteInBatches((limit) => this.agentRuns.deleteAgentRunsBatch(id, limit, tx));
    await this.agents.purgeAgent(id, tx);
  }

  /**
   * A due channel: skipped while a workspace has it (workspaces.channel_id is RESTRICT; the product never deletes such a
   * channel, it goes with its workspace); else erased with its children (`eraseChannel`).
   */
  private async purgeChannel(id: string, cutoff: Date, tx: DbTransaction): Promise<PurgeOutcome> {
    if (!(await this.channels.lockPurgeDueChannel(id, cutoff, tx))) return "notClaimed";
    if (await this.workspaces.hasWorkspaceOfChannel(id, tx)) return "skipped";
    await this.eraseChannel(id, tx);
    return "purged";
  }

  /** Erases a channel, whatever its own deleted_at: all its reminders (RESTRICT, named by the ticket), its room messages in batches, then the row (rooms and links cascade). */
  private async eraseChannel(id: string, tx: DbTransaction): Promise<void> {
    await this.reminders.deleteChannelReminders(id, tx);
    await deleteInBatches((limit) => this.channelMessages.deleteChannelMessagesBatch(id, limit, tx));
    await this.channels.purgeChannel(id, tx);
  }

  /**
   * A due workspace, purged whole (D492 63a; the files of its knowledge bases are already deleted, D490): its agents,
   * whatever their own deleted_at (agents.workspace_id is RESTRICT); the agent links and chunks (in batches) of its
   * knowledge bases; the row, whose members, invites, memories, knowledge bases and MCP rows cascade; its web search
   * policy and usage rows (RNX-392: app_configs, no foreign key); then its channel, which the row pointed at
   * (workspaces.channel_id is RESTRICT, so the row goes first).
   */
  private async purgeWorkspace(id: string, cutoff: Date, tx: DbTransaction): Promise<PurgeOutcome> {
    const workspace = await this.workspaces.lockPurgeDueWorkspace(id, cutoff, tx);
    if (!workspace) return "notClaimed";
    await this.eraseWorkspaceAgents(id, tx);
    await this.agentKnowledgeBases.deleteWorkspaceKnowledgeBaseLinks(id, tx);
    await deleteInBatches((limit) => this.knowledgeChunks.deleteWorkspaceChunksBatch(id, limit, tx));
    await this.workspaces.purgeWorkspace(id, tx);
    await this.appConfig.deleteWorkspaceWebSearchRows(id, tx);
    if (workspace.channelId !== null) await this.eraseChannel(workspace.channelId, tx);
    return "purged";
  }

  /** Erases every agent of a workspace, a page at a time; the workspace is locked, so no agent can be added meanwhile and the loop ends. */
  private async eraseWorkspaceAgents(workspaceId: string, tx: DbTransaction): Promise<void> {
    for (;;) {
      const page = await this.agents.listWorkspaceAgentIds(workspaceId, PURGE_PAGE_SIZE, tx);
      for (const { id } of page) await this.eraseAgent(id, tx);
      if (page.length < PURGE_PAGE_SIZE) return;
    }
  }
}
