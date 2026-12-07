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
  NotFoundException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Access } from "../../../common/decorators/access.decorator";
import { WorkspaceService } from "../service/workspace.service";
import { WorkspaceMemberService } from "../service/workspace-member.service";
import { WorkspaceInviteService } from "../service/workspace-invite.service";
import { WorkspaceQuotaService } from "../service/workspace-quota.service";
import { InviteMemberSchema } from "../dto/invite-member.dto";
import { UpdateMemberSchema } from "../dto/update-member.dto";
import { WorkspaceKnowledgeService } from "../service/workspace-knowledge.service";
import { CreateWorkspaceKnowledgeBaseSchema } from "../dto/create-workspace-knowledge-base.dto";
import { AddWorkspaceChunksSchema } from "../dto/add-workspace-chunks.dto";
import { SearchWorkspaceKnowledgeSchema } from "../dto/search-workspace-knowledge.dto";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";

@Controller("channels/:channelId/workspace")
@Access({ auth: ["session"] })
export class WorkspaceChannelController {
  constructor(
    private readonly workspaceService: WorkspaceService,
    private readonly memberService: WorkspaceMemberService,
    private readonly inviteService: WorkspaceInviteService,
    private readonly quotaService: WorkspaceQuotaService,
    private readonly knowledgeService: WorkspaceKnowledgeService,
  ) {}

  /** Resolve channel → workspace, ensuring the user owns the channel */
  private async resolveWorkspace(channelId: string, userId: string) {
    return this.workspaceService.resolveChannelWorkspace(channelId, userId);
  }

  /** Require that workspace exists for the channel */
  private async requireWorkspace(channelId: string, userId: string) {
    const { channel, workspace } = await this.resolveWorkspace(
      channelId,
      userId,
    );
    if (!workspace) {
      throw new NotFoundException("Workspace not enabled for this server");
    }
    return { channel, workspace };
  }

  // ─── Workspace CRUD ────────────────────────────────────────────────────────

  @Get()
  async getWorkspace(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { channel, workspace } = await this.resolveWorkspace(
      channelId,
      req.user.userId,
    );

    if (!workspace) {
      return {
        exists: false,
        channelId: channel.id,
        channelName: channel.name,
      };
    }

    const members = await this.workspaceService.listActiveMembers(workspace.id);

    return {
      exists: true,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        status: workspace.status,
        createdAt: workspace.createdAt,
      },
      members,
    };
  }

  @Post()
  @HttpCode(201)
  async createWorkspace(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.workspaceService.createChannelWorkspace(channelId, req.user.userId);
  }

  // ─── Members ────────────────────────────────────────────────────────────────

  @Get("members")
  async listMembers(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    return this.memberService.listMembers(workspace.id);
  }

  @Patch("members/:memberId")
  async updateMember(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("memberId", ParseUUIDPipe) memberId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);

    const parsed = UpdateMemberSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.memberService.updateMember(workspace.id, memberId, parsed.data);
  }

  @Delete("members/:memberId")
  async removeMember(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("memberId", ParseUUIDPipe) memberId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);
    return this.memberService.removeMember(workspace.id, memberId);
  }

  // ─── Invites ────────────────────────────────────────────────────────────────

  @Get("invites")
  async listInvites(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);
    return this.inviteService.listInvites(workspace.id);
  }

  @Post("invites")
  @HttpCode(201)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async createInvite(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);

    const parsed = InviteMemberSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.inviteService.createInvite(
      workspace.id,
      req.user.userId,
      parsed.data,
    );
  }

  @Post("invites/:inviteId/resend")
  @HttpCode(200)
  async resendInvite(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("inviteId", ParseUUIDPipe) inviteId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);
    return this.inviteService.resendInvite(inviteId, workspace.id);
  }

  @Post("invites/:inviteId/revoke")
  @HttpCode(200)
  async revokeInvite(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("inviteId", ParseUUIDPipe) inviteId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);
    return this.inviteService.revokeInvite(inviteId, workspace.id);
  }

  // ─── Quota ──────────────────────────────────────────────────────────────────

  @Get("quota")
  async getQuota(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    return this.quotaService.getQuota(workspace.id);
  }

  // ─── Knowledge Bases ────────────────────────────────────────────────────────

  @Get("knowledge")
  async listKnowledgeBases(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    return this.knowledgeService.listKnowledgeBases(workspace.id);
  }

  /** RNX-126: the workspace's deleted knowledge bases with their purgeAt; the workspace owner only (D64), as delete. */
  @Get("knowledge/deleted")
  async listDeletedKnowledgeBases(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
    ]);
    return this.knowledgeService.listDeletedKnowledgeBases(workspace.id);
  }

  /** RNX-126: restores a deleted knowledge base of the workspace; the workspace owner only (D64), as delete. */
  @Post("knowledge/:kbId/restore")
  @HttpCode(200)
  async restoreKnowledgeBase(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("kbId", ParseUUIDPipe) kbId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
    ]);
    return this.knowledgeService.restoreKnowledgeBase(workspace.id, kbId);
  }

  @Post("knowledge")
  @HttpCode(201)
  async createKnowledgeBase(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    // Only the workspace owner adds a knowledge base (RX-113, D63)
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
    ]);
    const parsed = CreateWorkspaceKnowledgeBaseSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.knowledgeService.createKnowledgeBase(
      workspace.id,
      req.user.userId,
      parsed.data,
    );
  }

  @Delete("knowledge/:kbId")
  async deleteKnowledgeBase(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("kbId", ParseUUIDPipe) kbId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    await this.workspaceService.requireRole(workspace.id, req.user.userId, [
      "owner",
      "admin",
    ]);
    await this.knowledgeService.deleteKnowledgeBase(workspace.id, kbId, req.user.userId);
    return { deleted: true };
  }

  @Get("knowledge/:kbId/chunks")
  async listChunks(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("kbId", ParseUUIDPipe) kbId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    return this.knowledgeService.listChunks(workspace.id, kbId);
  }

  @Post("knowledge/:kbId/chunks")
  @HttpCode(201)
  async addChunks(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("kbId", ParseUUIDPipe) kbId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    // RNX-218 (D237): adding chunks to a workspace knowledge base is the workspace owner's only.
    await this.workspaceService.requireRole(workspace.id, req.user.userId, ["owner"]);
    const parsed = AddWorkspaceChunksSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.knowledgeService.addChunks(
      workspace.id,
      kbId,
      req.user.userId,
      parsed.data.chunks,
    );
  }

  @Delete("knowledge/:kbId/chunks/:chunkId")
  async deleteChunk(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("kbId", ParseUUIDPipe) kbId: string,
    @Param("chunkId", ParseUUIDPipe) chunkId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    // RNX-218 (D237): deleting a chunk of a workspace knowledge base is the workspace owner's only.
    await this.workspaceService.requireRole(workspace.id, req.user.userId, ["owner"]);
    await this.knowledgeService.deleteChunk(workspace.id, kbId, chunkId);
    return { deleted: true };
  }

  @Post("knowledge/search")
  @HttpCode(200)
  async searchKnowledge(
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const { workspace } = await this.requireWorkspace(
      channelId,
      req.user.userId,
    );
    const parsed = SearchWorkspaceKnowledgeSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.knowledgeService.searchWorkspaceKnowledge(
      workspace.id,
      parsed.data.query,
      parsed.data.topK,
    );
  }
}
