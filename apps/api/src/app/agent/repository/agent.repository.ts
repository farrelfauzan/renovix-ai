import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { refuseDeleted } from "../../../common/utils/refuse-deleted";
import { LIVE_KNOWLEDGE_BASE } from "../../knowledge/config/live-knowledge-base";

/** The relations an agent is returned with after a create, an update and a template clone; live knowledge bases only (RNX-145). */
const AGENT_RELATIONS = {
  tools: true,
  integrations: true,
  knowledgeBases: { where: { knowledgeBase: LIVE_KNOWLEDGE_BASE } },
  channels: true,
  _count: { select: { runs: true } },
} satisfies Prisma.AgentInclude;

/**
 * The queries on `agents` (RX-133). Every method takes the transaction as its optional last argument.
 * The writes by id (`updateAgent`, `updateAgentStatus`, `softDeleteAgent`) take no user: the service checks
 * the owner with `findUserAgent` first. RNX-124: live rows only; PrismaService hides deleted agents from
 * top-level reads (VISIBLE_ONLY), and every write below names `deletedAt: null` itself. RNX-203: a user owns an agent when they own its workspace
 * (`agent.workspace.ownerId`); `agent.userId` is the creator, kept for information, the slug key and the quota.
 */
@Injectable()
export class AgentRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Serializes account-scoped entitlement checks and agent inserts. */
  acquireAccountEntitlementLock(userId: string, tx: DbTransaction) {
    return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('rnx76-entitlements:' || ${userId}))::text`;
  }

  /**
   * This user's live agent with this slug, if there is one (RNX-124: the slug key is a partial index, so findFirst).
   * RNX-125: an agent of a deleted workspace is found too (its slug is still taken in the index): the empty
   * `workspace` condition replaces the default filter's.
   */
  findAgentBySlug(userId: string, slug: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findFirst({
      where: { userId, slug, workspace: {} },
    });
  }

  /** The agent with this id if this user owns its workspace (RNX-203). */
  findUserAgent(agentId: string, userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findFirst({
      where: { id: agentId, workspace: { ownerId: userId, deletedAt: null } },
    });
  }

  /** The id and workspace (with its owner) of the agent with this id, if it exists (RNX-118: the link routes). */
  findAgentWorkspaceOwner(agentId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findUnique({
      where: { id: agentId },
      select: { id: true, workspaceId: true, workspace: { select: { ownerId: true } } },
    });
  }

  /** The agent with this id in a workspace this user owns (RNX-203), with every relation and its live (RNX-145) knowledge bases. */
  findAgentDetail(agentId: string, userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findFirst({
      where: { id: agentId, workspace: { ownerId: userId, deletedAt: null } },
      include: {
        tools: true,
        integrations: true,
        knowledgeBases: { where: { knowledgeBase: LIVE_KNOWLEDGE_BASE }, include: { knowledgeBase: true } },
        channels: true,
        _count: { select: { runs: true } },
      },
    });
  }

  /**
   * The agent with this id, with its enabled tools, its live (RNX-145) knowledge bases and its connected integrations (RX-134), for
   * a run. RNX-119: who may run it is decided by AgentRunPolicyService, not here. RNX-118: the agents it may call come
   * from AgentLinkService.
   */
  findAgentForRun(agentId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findUnique({
      where: { id: agentId },
      include: {
        tools: { where: { enabled: true } },
        knowledgeBases: { where: { knowledgeBase: LIVE_KNOWLEDGE_BASE } },
        integrations: { where: { status: "connected" } },
      },
    });
  }

  /** The agent with this id and its relations. */
  findAgentWithRelations(agentId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findUnique({
      where: { id: agentId },
      include: AGENT_RELATIONS,
    });
  }

  /** The agents in the workspaces this user owns (RNX-203), newest change first, each with its relations (live knowledge bases, RNX-145). */
  listOwnedAgents(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findMany({
      where: { workspace: { ownerId: userId, deletedAt: null } },
      include: {
        tools: true,
        integrations: true,
        knowledgeBases: { where: { knowledgeBase: LIVE_KNOWLEDGE_BASE } },
        channels: true,
        _count: { select: { runs: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  /** The 50 newest public active agents, with the owner's email. */
  listPublicAgents(tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findMany({
      where: { isPublic: true, status: "active" },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        avatar: true,
        model: true,
        _count: { select: { runs: true } },
        user: { select: { email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  /** The public active agent with this id, with its tools. */
  findPublicTemplate(templateId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findFirst({
      where: { id: templateId, isPublic: true, status: "active" },
      include: { tools: true },
    });
  }

  /** How many agents this user has created (the plan quota counts by creator). */
  countAgentsByUser(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.count({ where: { userId } });
  }

  /** Creates an agent of this user and returns it with its relations. */
  createAgent(
    userId: string,
    data: Omit<Prisma.AgentUncheckedCreateInput, "userId">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).agent.create({
      data: { userId, ...data },
      include: AGENT_RELATIONS,
    });
  }

  /** Updates the live agent with this id and returns it with its relations; 404 when it is deleted (RNX-124). */
  updateAgent(
    agentId: string,
    data: Prisma.AgentUncheckedUpdateInput,
    tx?: DbTransaction,
  ) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).agent.update({
        where: { id: agentId, deletedAt: null },
        data,
        include: AGENT_RELATIONS,
      }),
      "Agent not found",
    );
  }

  /** Sets the status of the live agent with this id and returns the agent; 404 when it is deleted (RNX-124). */
  updateAgentStatus(agentId: string, status: string, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).agent.update({
        where: { id: agentId, deletedAt: null },
        data: { status },
      }),
      "Agent not found",
    );
  }

  /** Soft-deletes the live agent with this id, by this user (RNX-124): the row stays. Returns the rows written. */
  async softDeleteAgent(agentId: string, deletedById: string, tx?: DbTransaction): Promise<number> {
    const { count } = await (tx ?? this.prisma).agent.updateMany({
      where: { id: agentId, deletedAt: null },
      data: { deletedAt: new Date(), deletedById },
    });
    return count;
  }

  /** The id of the agent with this id if it is deleted (RNX-124): the caller's condition on deletedAt wins over the default filter. */
  findDeletedAgent(agentId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findFirst({
      where: { id: agentId, deletedAt: { not: null } },
      select: { id: true },
    });
  }

  /**
   * RNX-126: the deleted agents in the live workspaces this user owns, newest-deleted first, `take` at most. An agent of
   * a deleted workspace is left out (its workspace is restored first), as is one past its purge date (RNX-393).
   */
  listDeletedAgents(ownerId: string, take: number, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findMany({
      where: { deletedAt: { gt: cutoff }, workspace: { ownerId, deletedAt: null } },
      select: { id: true, name: true, slug: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
      take,
    });
  }

  /** RNX-126: the creator and slug of the deleted agent with this id, if it is in a live workspace this user owns and not past its purge date (RNX-393). */
  findDeletedOwnedAgent(agentId: string, ownerId: string, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findFirst({
      where: { id: agentId, deletedAt: { gt: cutoff }, workspace: { ownerId, deletedAt: null } },
      select: { userId: true, slug: true },
    });
  }

  /**
   * RNX-126: the slugs starting with `prefix` held in the slug key by this creator's live agents, those of a deleted
   * workspace included (the empty `workspace` condition replaces the default filter's, as in findAgentBySlug).
   */
  listTakenSlugs(userId: string, prefix: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findMany({
      where: { userId, slug: { startsWith: prefix }, workspace: {} },
      select: { slug: true },
    });
  }

  /**
   * RNX-126: the agents of this workspace that are not deleted themselves, whether the workspace is deleted or not (the
   * empty `workspace` condition replaces the default filter's).
   */
  countUndeletedWorkspaceAgents(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.count({ where: { workspaceId, workspace: {} } });
  }

  /**
   * RNX-126: restores the deleted agent with this id in a live workspace this user owns, with this slug; one conditional
   * write. 404 when there is no such deleted agent (one past its purge date, RNX-393, is none), 409 when a live agent of its creator took the slug meanwhile.
   */
  async restoreAgent(agentId: string, ownerId: string, slug: string, cutoff: Date, tx?: DbTransaction) {
    try {
      return await refuseDeleted(() =>
        (tx ?? this.prisma).agent.update({
          where: { id: agentId, deletedAt: { gt: cutoff }, workspace: { ownerId, deletedAt: null } },
          data: { deletedAt: null, deletedById: null, slug },
          select: { id: true, name: true, slug: true },
        }),
        "Agent not found",
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictException("Another agent took this slug; try again");
      }
      throw err;
    }
  }

  /** The workspace id of the agent with this id and whether it is a default workspace (RNX-117), if the agent exists. */
  findAgentWorkspaceId(agentId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agent.findUnique({
      where: { id: agentId },
      select: { workspaceId: true, workspace: { select: { isDefault: true } } },
    });
  }

  /** RNX-127: the ids of one page of the agents deleted at or before the cutoff, whatever their workspace (raw SQL: no default filter). */
  listPurgeDueAgentIds(page: PurgePage, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM agents WHERE deleted_at <= ${page.cutoff} AND id > ${page.afterId} ORDER BY id LIMIT ${page.limit}`;
  }

  /**
   * RNX-127: locks the agent with this id until the end of `tx` if it is still deleted at or before the cutoff, skipping
   * it when another transaction holds it (FOR UPDATE SKIP LOCKED). True when this transaction holds it.
   */
  async lockPurgeDueAgent(id: string, cutoff: Date, tx: DbTransaction): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM agents WHERE id = ${id} AND deleted_at <= ${cutoff} FOR UPDATE SKIP LOCKED`;
    return rows.length > 0;
  }

  /**
   * RNX-127 (D492): the ids of up to `limit` agents of this workspace, deleted or not, in id order (raw SQL: no default
   * filter). The purge of a workspace erases them page by page, so the next call returns the next ones.
   */
  listWorkspaceAgentIds(workspaceId: string, limit: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM agents WHERE workspace_id = ${workspaceId} ORDER BY id LIMIT ${limit}`;
  }

  /**
   * RNX-127: hard-deletes the agent with this id. Its tools, integrations, channels, knowledge base and channel links,
   * agent links and remaining runs go with it (ON DELETE CASCADE); its guardrail rows keep their row with no agent (SET NULL).
   */
  purgeAgent(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`DELETE FROM agents WHERE id = ${id}`;
  }
}
