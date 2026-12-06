import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from "@nestjs/common";
import type { Prisma } from "@generated/prisma/client.js";
import { KnowledgeBaseRepository } from "../../knowledge/repository/knowledge-base.repository";
import { ProviderRouter } from "../../providers/provider-router";
import { ModelRegistryService } from "../../config/model-registry.service";
import { ModelUnavailableException } from "../../config/errors/model-unavailable.exception";
import { WorkspaceService } from "../../workspace/service/workspace.service";
import { WorkspaceRepository } from "../../workspace/repository/workspace.repository";
import type { CreateAgentDto } from "../dto/create-agent.dto";
import type { UpdateAgentDto } from "../dto/update-agent.dto";
import type { CloneAgentDto } from "../dto/clone-agent.dto";
import {
  WHATSAPP_WEBHOOK_SECRET_REQUIRED,
  WhatsappChannelConfigSchema,
} from "../dto/agent-chat.dto";
import { slugify } from "../../../common/utils/slugify";
import { purgeCutoff } from "../../../common/utils/purge-cutoff";
import { withPurgeAt } from "../../../common/utils/with-purge-at";
import { DELETED_LIST_LIMIT } from "../../../common/config/deleted-list-limit";
import { pickFreeSlug } from "../utils/pick-free-slug";
import { AgentRepository } from "../repository/agent.repository";
import { AgentToolRepository } from "../repository/agent-tool.repository";
import { AgentIntegrationRepository } from "../repository/agent-integration.repository";
import { AgentKnowledgeBaseRepository } from "../repository/agent-knowledge-base.repository";
import { AgentChannelRepository } from "../repository/agent-channel.repository";
import { AgentRunPolicyService } from "./agent-run-policy.service";
import { EntitlementService } from "../../offers/service/entitlement.service";
import { TransactionService } from "../../prisma/transaction.service";
import { isWhatsappEnabled } from "../../../common/utils/is-whatsapp-enabled";
import { WHATSAPP_CHANNELS_UNAVAILABLE_MESSAGE } from "../config/whatsapp-channels-unavailable-message";

/** RNX-118: the tool type that call_agent replaced; a template row of it is not cloned. */
const REMOVED_DELEGATE_TOOL = "delegate_to_subagent";

@Injectable()
export class AgentService {
  constructor(
    private readonly agents: AgentRepository,
    private readonly agentTools: AgentToolRepository,
    private readonly agentIntegrations: AgentIntegrationRepository,
    private readonly agentKnowledgeBases: AgentKnowledgeBaseRepository,
    private readonly agentChannels: AgentChannelRepository,
    private readonly knowledgeBases: KnowledgeBaseRepository,
    private readonly providerRouter: ProviderRouter,
    private readonly workspaceService: WorkspaceService,
    private readonly registry: ModelRegistryService,
    private readonly workspaces: WorkspaceRepository,
    private readonly policy: AgentRunPolicyService,
    private readonly entitlements: EntitlementService,
    private readonly transactions: TransactionService,
  ) {}

  private async generateUniqueSlug(
    userId: string,
    name: string,
  ): Promise<string> {
    const baseSlug = slugify(name);
    let slug = baseSlug;
    let counter = 1;

    while (true) {
      const existing = await this.agents.findAgentBySlug(userId, slug);
      if (!existing) return slug;
      slug = `${baseSlug}-${counter}`;
      counter++;
    }
  }

  async create(userId: string, dto: CreateAgentDto) {
    // The workspace must be the caller's own (403); without one the agent goes into the caller's default
    // workspace (RNX-117), created here for an account without one (RNX-203).
    if (dto.workspaceId) await this.resolveTargetWorkspace(userId, dto.workspaceId);
    else await this.checkAgentLimit(userId);
    await this.checkModelTier(userId, dto.model);
    const workspaceId = await this.resolveTargetWorkspace(userId, dto.workspaceId);
    const slug = await this.generateUniqueSlug(userId, dto.name);

    return this.transactions.run(async (tx) => {
      await this.agents.acquireAccountEntitlementLock(userId, tx);
      await this.checkAgentLimit(userId, tx);
      return this.agents.createAgent(userId, { workspaceId, name: dto.name, slug, description: dto.description, avatar: dto.avatar, systemPrompt: dto.systemPrompt, model: dto.model, temperature: dto.temperature ?? 0.7, maxTokens: dto.maxTokens, isPublic: dto.isPublic ?? false }, tx);
    });
  }

  async list(userId: string) {
    return this.agents.listOwnedAgents(userId);
  }

  async findById(userId: string, agentId: string) {
    const agent = await this.agents.findAgentDetail(agentId, userId);

    if (!agent) {
      throw new NotFoundException("Agent not found");
    }

    return agent;
  }

  async update(userId: string, agentId: string, dto: UpdateAgentDto) {
    const agent = await this.verifyOwnership(userId, agentId);
    if (dto.model !== undefined && dto.model !== agent.model) await this.checkModelTier(userId, dto.model);

    const data: Prisma.AgentUncheckedUpdateInput = {};

    if (dto.name !== undefined) {
      data.name = dto.name;
      // The slug is unique per creator (RNX-203: the caller may own the workspace without being the creator)
      data.slug = await this.generateUniqueSlug(agent.userId, dto.name);
    }
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.avatar !== undefined) data.avatar = dto.avatar;
    if (dto.systemPrompt !== undefined) data.systemPrompt = dto.systemPrompt;
    if (dto.model !== undefined) data.model = dto.model;
    if (dto.temperature !== undefined) data.temperature = dto.temperature;
    if (dto.maxTokens !== undefined) data.maxTokens = dto.maxTokens;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.isPublic !== undefined) data.isPublic = dto.isPublic;

    return this.agents.updateAgent(agentId, data);
  }

  /**
   * RNX-124: soft-deletes the agent (deletedAt, deletedById) and erases its integrations (decision 25) in one
   * transaction. Its other child rows (tools, knowledge bases, channels, runs, links) stay. 404 when it is not
   * there or already deleted.
   */
  async delete(userId: string, agentId: string) {
    await this.verifyOwnership(userId, agentId);
    await this.transactions.run(async (tx) => {
      const deleted = await this.agents.softDeleteAgent(agentId, userId, tx);
      if (deleted === 0) throw new NotFoundException("Agent not found");
      await this.agentIntegrations.deleteAgentIntegrations(agentId, tx);
    });
    return { deleted: true };
  }

  /** RNX-126: the deleted agents of the live workspaces this user owns, newest-deleted first, each with its purgeAt. */
  async listDeleted(userId: string) {
    const agents = await this.agents.listDeletedAgents(userId, DELETED_LIST_LIMIT, purgeCutoff(new Date()));
    return agents.map(withPurgeAt);
  }

  /**
   * RNX-126: restores a deleted agent of a live workspace this user owns (404 otherwise: another's agent, a live one,
   * one whose workspace is still deleted). Under create's lock, its creator's maxAgents is checked as create checks it
   * (create's error). It gets its slug back, or the first free `<slug>-<n>` when a live agent of its creator holds it.
   * Its integrations were erased at delete and stay gone (decision 25).
   */
  async restore(userId: string, agentId: string) {
    const cutoff = purgeCutoff(new Date());
    return this.transactions.run(async (tx) => {
      const agent = await this.agents.findDeletedOwnedAgent(agentId, userId, cutoff, tx);
      if (!agent) throw new NotFoundException("Agent not found");
      await this.agents.acquireAccountEntitlementLock(agent.userId, tx);
      await this.checkAgentLimit(agent.userId, tx);
      const taken = await this.agents.listTakenSlugs(agent.userId, agent.slug, tx);
      const slug = pickFreeSlug(agent.slug, taken.map((row) => row.slug));
      return this.agents.restoreAgent(agentId, userId, slug, cutoff, tx);
    });
  }

  async publish(userId: string, agentId: string) {
    await this.verifyOwnership(userId, agentId);

    return this.agents.updateAgentStatus(agentId, "active");
  }

  async updateStatus(userId: string, agentId: string, status: string) {
    await this.verifyOwnership(userId, agentId);

    return this.agents.updateAgentStatus(agentId, status);
  }

  async listPublic() {
    return this.agents.listPublicAgents();
  }

  async cloneFromTemplate(
    userId: string,
    templateId: string,
    dto: CloneAgentDto = {},
  ) {
    const template = await this.agents.findPublicTemplate(templateId);

    if (!template) {
      throw new NotFoundException("Template not found");
    }

    if (dto.workspaceId) await this.resolveTargetWorkspace(userId, dto.workspaceId);
    else await this.checkAgentLimit(userId);
    await this.checkModelTier(userId, template.model);
    const workspaceId = await this.resolveTargetWorkspace(userId, dto.workspaceId);
    const slug = await this.generateUniqueSlug(userId, template.name);

    const agent = await this.transactions.run(async (tx) => {
      await this.agents.acquireAccountEntitlementLock(userId, tx);
      await this.checkAgentLimit(userId, tx);
      return this.agents.createAgent(userId, {
      workspaceId,
      name: template.name,
      slug,
      description: template.description,
      avatar: template.avatar,
      systemPrompt: template.systemPrompt,
      model: template.model,
      temperature: template.temperature,
      maxTokens: template.maxTokens,
      isPublic: false,
      }, tx);
    });

    // Clone tools; RNX-118: never the old delegate_to_subagent row, and a clone gets no links
    const tools = template.tools.filter((t) => t.toolType !== REMOVED_DELEGATE_TOOL);
    if (tools.length > 0) {
      await this.agentTools.createAgentTools(
        agent.id,
        tools.map((t) => ({
          toolType: t.toolType,
          config: t.config ?? undefined,
          enabled: t.enabled,
        })),
      );
    }

    return this.agents.findAgentWithRelations(agent.id);
  }

  // ─── Tools ───

  async attachTool(
    userId: string,
    agentId: string,
    toolType: string,
    config?: Prisma.InputJsonObject,
    enabled = true,
  ) {
    await this.verifyOwnership(userId, agentId);

    return this.agentTools.createAgentTool(agentId, {
      toolType,
      config,
      enabled,
    });
  }

  async removeTool(userId: string, agentId: string, toolId: string) {
    await this.verifyOwnership(userId, agentId);

    const tool = await this.agentTools.findAgentTool(toolId, agentId);
    if (!tool) throw new NotFoundException("Tool not found");

    await this.agentTools.deleteAgentTool(toolId);
    return { deleted: true };
  }

  // ─── Integrations ───

  async attachIntegration(
    userId: string,
    agentId: string,
    provider: string,
    config: Prisma.InputJsonObject,
    scopes: string[],
  ) {
    await this.verifyOwnership(userId, agentId);
    return this.transactions.run(async (tx) => {
      await this.agentIntegrations.acquireAccountEntitlementLock(userId, tx);
      await this.checkIntegrationLimit(userId, agentId, tx);
      return this.agentIntegrations.createAgentIntegration(agentId, { provider, config, scopes, status: "connected" }, tx);
    });
  }

  async removeIntegration(
    userId: string,
    agentId: string,
    integrationId: string,
  ) {
    await this.verifyOwnership(userId, agentId);

    const integration = await this.agentIntegrations.findAgentIntegration(
      integrationId,
      agentId,
    );
    if (!integration) throw new NotFoundException("Integration not found");

    await this.agentIntegrations.deleteAgentIntegration(integrationId);
    return { deleted: true };
  }

  // ─── Knowledge Bases ───

  async attachKnowledgeBase(
    userId: string,
    agentId: string,
    knowledgeBaseId: string,
  ) {
    const agent = await this.verifyOwnership(userId, agentId);

    const kb = await this.knowledgeBases.findKnowledgeBaseById(knowledgeBaseId);
    if (!kb) throw new NotFoundException("Knowledge base not found");

    if (kb.workspaceId) {
      // A workspace base: only to an agent in the same workspace, by its
      // owner (RX-113; RNX-260: collaborators do not manage agents, D259)
      if (agent.workspaceId !== kb.workspaceId) {
        throw new NotFoundException("Knowledge base not found");
      }
      await this.workspaceService.requireRole(kb.workspaceId, userId, [
        "owner",
      ]);
    } else if (kb.userId !== userId) {
      // A personal base: only its owner's own agents
      throw new NotFoundException("Knowledge base not found");
    }

    return this.agentKnowledgeBases.createAgentKnowledgeBase(
      agentId,
      knowledgeBaseId,
    );
  }

  async removeKnowledgeBase(
    userId: string,
    agentId: string,
    knowledgeBaseId: string,
  ) {
    await this.verifyOwnership(userId, agentId);

    const akb = await this.agentKnowledgeBases.findAgentKnowledgeBase(
      agentId,
      knowledgeBaseId,
    );
    if (!akb)
      throw new NotFoundException("Knowledge base attachment not found");

    await this.agentKnowledgeBases.deleteAgentKnowledgeBase(akb.id);
    return { deleted: true };
  }

  // ─── Channels ───

  async deployChannel(
    userId: string,
    agentId: string,
    channelType: string,
    config?: Prisma.InputJsonObject,
  ) {
    // RNX-430: no WhatsApp channel is stored while WhatsApp is off.
    if (channelType === "whatsapp" && !isWhatsappEnabled()) throw new ForbiddenException(WHATSAPP_CHANNELS_UNAVAILABLE_MESSAGE);
    await this.verifyOwnership(userId, agentId);
    await this.entitlements.requireChannel(userId, channelType);

    return this.agentChannels.createAgentChannel(agentId, {
      channelType,
      config,
      status: "active",
    });
  }

  async updateChannel(
    userId: string,
    agentId: string,
    channelId: string,
    config: Record<string, unknown>,
  ) {
    await this.verifyOwnership(userId, agentId);

    const channel = await this.agentChannels.findAgentChannel(
      channelId,
      agentId,
    );
    if (!channel) throw new NotFoundException("Channel not found");
    // RNX-430: an existing WhatsApp channel stays as it is while WhatsApp is off.
    if (channel.channelType === "whatsapp" && !isWhatsappEnabled()) throw new ForbiddenException(WHATSAPP_CHANNELS_UNAVAILABLE_MESSAGE);
    if (
      channel.channelType === "whatsapp" &&
      !WhatsappChannelConfigSchema.safeParse(config).success
    ) {
      throw new BadRequestException({
        error: {
          message: "Invalid request body",
          type: "invalid_request_error",
          details: { webhookSecret: [WHATSAPP_WEBHOOK_SECRET_REQUIRED] },
        },
      });
    }

    // The body was parsed from JSON, so every value is a JSON value (the schema types it unknown)
    return this.agentChannels.updateAgentChannelConfig(channelId, config as Prisma.InputJsonObject);
  }

  async removeChannel(userId: string, agentId: string, channelId: string) {
    await this.verifyOwnership(userId, agentId);

    const channel = await this.agentChannels.findAgentChannel(
      channelId,
      agentId,
    );
    if (!channel) throw new NotFoundException("Channel not found");

    await this.agentChannels.deleteAgentChannel(channelId);
    return { deleted: true };
  }

  // ─── Subscription ───

  /**
   * RNX-251: the caller's package (their purchase snapshots, bought or granted by a code, through EntitlementService),
   * or null without one; the chat shows the agents page only with one.
   */
  async getSubscription(userId: string) {
    return { subscription: await this.entitlements.getForUser(userId) };
  }

  // ─── Prompt Generation ───

  async generatePrompt(name: string, description?: string) {
    const userMessage = description
      ? `Agent name: "${name}"\nDescription: "${description}"`
      : `Agent name: "${name}"`;

    // RX-178: the cheapest resolvable Standard model, never a hard-coded vendor id.
    const connection = await this.registry.resolveCheapestConnection("standard");
    const response = await this.providerRouter.chat({
      connection,
      model: connection.slug,
      messages: [
        {
          role: "system",
          content:
            "You are a prompt engineering assistant. Given an AI agent's name and optional description, generate a concise system prompt (1 paragraph, 3-5 sentences) that defines the agent's role, personality, and behavior. Be specific and actionable. Output ONLY the system prompt text, no explanation or formatting. Do not wrap in quotes.",
        },
        { role: "user", content: userMessage },
      ],
      temperature: 0.9,
      max_tokens: 1024,
      reasoning_effort: "high",
    });

    const content = response.choices?.[0]?.message?.content?.trim() || "";
    return { prompt: content };
  }

  // ─── Helpers ───

  /**
   * The agent, when this user owns its workspace (RNX-203), for a write. RNX-260 (D259): 403 for anyone else inside
   * the agent's workspace (a collaborator, run policy), 404 for anyone outside it (as for an agent they cannot see).
   */
  private async verifyOwnership(userId: string, agentId: string) {
    const agent = await this.agents.findUserAgent(agentId, userId);
    if (agent) return agent;
    const target = await this.agents.findAgentWorkspaceId(agentId);
    if (target && (await this.policy.isInsideWorkspace(target.workspaceId, userId))) {
      throw new ForbiddenException("Only the workspace owner can change this agent");
    }
    throw new NotFoundException("Agent not found");
  }

  /**
   * The workspace a new agent goes into (RNX-203): the given one if the caller owns it (else 403, nothing
   * stored), otherwise the caller's default workspace (RNX-117).
   */
  private async resolveTargetWorkspace(
    userId: string,
    workspaceId?: string,
  ): Promise<string> {
    if (!workspaceId) {
      return (await this.workspaces.ensureDefaultWorkspace(userId)).id;
    }
    const owned = await this.workspaces.findOwnedWorkspace(workspaceId, userId);
    if (!owned) throw new ForbiddenException("You do not own this workspace");
    return owned.id;
  }

  private async checkAgentLimit(userId: string, tx?: import("../../prisma/db-transaction").DbTransaction) {
    const count = await this.agents.countAgentsByUser(userId, tx);
    await this.entitlements.requireLimit(userId, "maxAgents", count, tx);
  }

  private async checkIntegrationLimit(userId: string, agentId: string, tx?: import("../../prisma/db-transaction").DbTransaction) {
    const count = await this.agentIntegrations.countAgentIntegrations(agentId, tx);
    await this.entitlements.requireLimit(userId, "maxConnectedTools", count, tx);
  }

  /**
   * RNX-76 B2b (Q7): the model (a slug, or a provider model id, as an agent run resolves it) must be known (400
   * otherwise) and of a tier the user's packages allow (400 PACKAGE_LIMIT_REACHED otherwise). Reads only.
   */
  private async checkModelTier(userId: string, model: string) {
    const modelConfig = await this.registry.resolveModel(model);
    if (!modelConfig) throw new ModelUnavailableException();
    await this.entitlements.requireModelTier(userId, modelConfig.tier);
  }
}
