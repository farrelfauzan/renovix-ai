import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Req,
  HttpCode,
  ParseUUIDPipe,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Access } from "../../../common/decorators/access.decorator";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";
import { AgentService } from "../service/agent.service";
import { getAvailableTools } from "../utils/get-available-tools";
import { CreateAgentSchema } from "../dto/create-agent.dto";
import { UpdateAgentSchema } from "../dto/update-agent.dto";
import { CloneAgentSchema } from "../dto/clone-agent.dto";
import { GeneratePromptSchema } from "../dto/generate-prompt.dto";
import { UpdateAgentStatusSchema } from "../dto/update-agent-status.dto";
import { UpdateAgentChannelSchema } from "../dto/update-agent-channel.dto";
import {
  AttachToolSchema,
  AttachIntegrationSchema,
  DeployChannelSchema,
  AttachKnowledgeBaseSchema,
} from "../dto/agent-chat.dto";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";

@Controller("agents")
@Access({ auth: ["session"] })
export class AgentController {
  constructor(private readonly agentService: AgentService) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async create(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const parsed = CreateAgentSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.create(req.user.userId, parsed.data);
  }

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    return this.agentService.list(req.user.userId);
  }

  @Get("tools/available")
  async getAvailableTools() {
    return getAvailableTools();
  }

  @Get("public")
  async listPublic() {
    return this.agentService.listPublic();
  }

  @Post("generate-prompt")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async generatePrompt(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const parsed = GeneratePromptSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.agentService.generatePrompt(parsed.data.name, parsed.data.description);
  }

  @Post("clone/:templateId")
  @HttpCode(201)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async cloneFromTemplate(
    @Param("templateId", ParseUUIDPipe) templateId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = CloneAgentSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.cloneFromTemplate(
      req.user.userId,
      templateId,
      parsed.data,
    );
  }

  @Get("subscription")
  async getSubscription(@Req() req: AuthenticatedRequest) {
    return this.agentService.getSubscription(req.user.userId);
  }

  /** RNX-126: the caller's deleted agents with their purgeAt (declared before `:id`). */
  @Get("deleted")
  async listDeleted(@Req() req: AuthenticatedRequest) {
    return this.agentService.listDeleted(req.user.userId);
  }

  @Get(":id")
  async findById(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.agentService.findById(req.user.userId, id);
  }

  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = UpdateAgentSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.update(req.user.userId, id, parsed.data);
  }

  @Delete(":id")
  @HttpCode(204)
  async delete(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.agentService.delete(req.user.userId, id);
  }

  /** RNX-126: restores the caller's deleted agent (the owner only, as delete). */
  @Post(":id/restore")
  @HttpCode(200)
  async restore(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.agentService.restore(req.user.userId, id);
  }

  @Patch(":id/status")
  async updateStatus(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = UpdateAgentStatusSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.agentService.updateStatus(req.user.userId, id, parsed.data.status);
  }

  @Post(":id/publish")
  @HttpCode(200)
  async publish(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.agentService.publish(req.user.userId, id);
  }

  // ─── Tools ───

  @Post(":id/tools")
  @HttpCode(201)
  async attachTool(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = AttachToolSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.attachTool(
      req.user.userId,
      id,
      parsed.data.toolType,
      parsed.data.config,
      parsed.data.enabled,
    );
  }

  @Delete(":id/tools/:toolId")
  @HttpCode(204)
  async removeTool(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("toolId", ParseUUIDPipe) toolId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.agentService.removeTool(req.user.userId, id, toolId);
  }

  // ─── Integrations ───

  @Post(":id/integrations")
  @HttpCode(201)
  async attachIntegration(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = AttachIntegrationSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.attachIntegration(
      req.user.userId,
      id,
      parsed.data.provider,
      parsed.data.config,
      parsed.data.scopes,
    );
  }

  @Delete(":id/integrations/:integrationId")
  @HttpCode(204)
  async removeIntegration(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("integrationId", ParseUUIDPipe) integrationId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.agentService.removeIntegration(
      req.user.userId,
      id,
      integrationId,
    );
  }

  // ─── Knowledge Bases ───

  @Post(":id/knowledge-bases")
  @HttpCode(201)
  async attachKnowledgeBase(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = AttachKnowledgeBaseSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.attachKnowledgeBase(
      req.user.userId,
      id,
      parsed.data.knowledgeBaseId,
    );
  }

  @Delete(":id/knowledge-bases/:kbId")
  @HttpCode(204)
  async removeKnowledgeBase(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("kbId", ParseUUIDPipe) kbId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.agentService.removeKnowledgeBase(req.user.userId, id, kbId);
  }

  // ─── Channels ───

  @Post(":id/channels")
  @HttpCode(201)
  async deployChannel(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = DeployChannelSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.agentService.deployChannel(
      req.user.userId,
      id,
      parsed.data.channelType,
      parsed.data.config,
    );
  }

  @Patch(":id/channels/:channelId")
  async updateChannel(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = UpdateAgentChannelSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.agentService.updateChannel(
      req.user.userId,
      id,
      channelId,
      parsed.data,
    );
  }

  @Delete(":id/channels/:channelId")
  @HttpCode(204)
  async removeChannel(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.agentService.removeChannel(req.user.userId, id, channelId);
  }
}
