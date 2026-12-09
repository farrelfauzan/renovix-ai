import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { TransactionService } from "../../prisma/transaction.service";
import { UserRepository } from "../../auth/repository/user.repository";
import { WorkspaceInviteRepository } from "../repository/workspace-invite.repository";
import { WorkspaceMemberRepository } from "../repository/workspace-member.repository";
import { WorkspaceRepository } from "../repository/workspace.repository";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { EmailJobService } from "../../email/service/email-job.service";
import { randomBytes } from "crypto";
import type { InviteMemberDto } from "../dto/invite-member.dto";
import { hashToken } from "../utils/hash-token";
import { normalizeEmail } from "../utils/normalize-email";

@Injectable()
export class WorkspaceInviteService {
  constructor(
    private readonly transactions: TransactionService,
    private readonly users: UserRepository,
    private readonly invites: WorkspaceInviteRepository,
    private readonly workspaceMembers: WorkspaceMemberRepository,
    private readonly workspaces: WorkspaceRepository,
    private readonly quotaService: WorkspaceQuotaService,
    private readonly emailJobService: EmailJobService,
  ) {}

  async createInvite(
    workspaceId: string,
    invitedById: string,
    dto: InviteMemberDto,
  ) {
    const emailNormalized = normalizeEmail(dto.email);

    await this.quotaService.requireOwnerCollaboration(workspaceId);

    // Check if user is already a member
    const existingUser = await this.users.findUserByEmail(emailNormalized);

    if (existingUser) {
      const existingMember = await this.workspaceMembers.findMembership(workspaceId, existingUser.id);

      if (existingMember && existingMember.status === "active") {
        throw new BadRequestException(
          "User is already a member of this workspace",
        );
      }
    }

    // Check seat limit (RNX-454: a person who already holds a company seat takes no new one)
    await this.quotaService.enforceCanAddMember(workspaceId, existingUser?.id);

    // Revoke existing pending invite for same email in this workspace
    await this.invites.revokePendingInvites(workspaceId, emailNormalized);

    // Generate token
    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invite = await this.invites.createInvite(workspaceId, invitedById, {
      email: dto.email.trim(),
      emailNormalized,
      tokenHash,
      role: dto.role,
      expiresAt,
    });

    // Get workspace and inviter info for email
    const workspace = await this.workspaces.findWorkspaceOrThrow(workspaceId);
    const inviter = await this.users.findEmailOrThrow(invitedById);

    // Queue invite email
    await this.emailJobService.enqueue({
      type: "workspace_invite",
      recipientEmail: dto.email.trim(),
      payload: {
        inviteId: invite.id,
        token: rawToken,
        workspaceName: workspace.name,
        inviterEmail: inviter.email,
        role: dto.role,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      status: invite.status,
      expiresAt: invite.expiresAt,
    };
  }

  async acceptInvite(token: string, userId: string) {
    const tokenHash = hashToken(token);

    const invite = await this.invites.findInviteByTokenHash(tokenHash);

    if (!invite) {
      throw new NotFoundException("Invite not found or invalid token");
    }

    if (invite.status !== "pending") {
      throw new BadRequestException(`Invite is already ${invite.status}`);
    }

    if (new Date() > invite.expiresAt) {
      await this.invites.updateInvite(invite.id, { status: "expired" });
      throw new BadRequestException("Invite has expired");
    }

    // Verify email match
    const user = await this.users.findUserOrThrow(userId);

    if (normalizeEmail(user.email) !== invite.emailNormalized) {
      throw new BadRequestException(
        "This invite was sent to a different email address. Please sign in with the correct account.",
      );
    }

    await this.quotaService.enforceCollaboration(invite.workspaceId);

    // Check for existing membership
    const existingMember = await this.workspaceMembers.findMembership(invite.workspaceId, userId);

    if (existingMember && existingMember.status === "active") {
      // Already a member, just mark invite as accepted
      await this.invites.updateInvite(invite.id, {
        status: "accepted",
        acceptedById: userId,
        acceptedAt: new Date(),
      });

      const ws = await this.workspaces.findWorkspaceChannelId(invite.workspaceId);

      return {
        workspaceId: invite.workspaceId,
        channelId: ws?.channelId ?? null,
        alreadyMember: true,
      };
    }

    // Create or reactivate membership, after the seat check in the same transaction (RNX-454: it locks the company row)
    await this.transactions.run(async (tx) => {
      await this.quotaService.enforceCanAddMember(invite.workspaceId, userId, tx);
      if (existingMember) {
        await this.workspaceMembers.updateMember(
          existingMember.id,
          { status: "active", role: invite.role, joinedAt: new Date() },
          tx,
        );
      } else {
        await this.workspaceMembers.createActiveMember(invite.workspaceId, userId, invite.role, tx);
      }
      await this.invites.updateInvite(
        invite.id,
        {
          status: "accepted",
          acceptedById: userId,
          acceptedAt: new Date(),
        },
        tx,
      );
    });

    // Resolve channelId for redirect
    const workspace = await this.workspaces.findWorkspaceChannelId(invite.workspaceId);

    return {
      workspaceId: invite.workspaceId,
      channelId: workspace?.channelId ?? null,
      alreadyMember: false,
    };
  }

  async revokeInvite(inviteId: string, workspaceId: string) {
    const invite = await this.invites.findPendingInvite(inviteId, workspaceId);

    if (!invite) {
      throw new NotFoundException("Pending invite not found");
    }

    const revoked = await this.invites.updateInvite(inviteId, { status: "revoked" });

    return {
      id: revoked.id,
      email: revoked.email,
      role: revoked.role,
      status: revoked.status,
      expiresAt: revoked.expiresAt,
    };
  }

  async resendInvite(inviteId: string, workspaceId: string) {
    await this.quotaService.requireOwnerCollaboration(workspaceId);

    const invite = await this.invites.findPendingInviteWithWorkspace(inviteId, workspaceId);

    if (!invite) {
      throw new NotFoundException("Pending invite not found");
    }

    if (new Date() > invite.expiresAt) {
      throw new BadRequestException(
        "Invite has expired. Create a new invite instead.",
      );
    }

    const inviter = await this.users.findEmailOrThrow(invite.invitedById);

    // Generate a new token for resend
    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);

    await this.invites.updateInvite(inviteId, { tokenHash });

    await this.emailJobService.enqueue({
      type: "workspace_invite",
      recipientEmail: invite.email,
      payload: {
        inviteId: invite.id,
        token: rawToken,
        workspaceName: invite.workspace.name,
        inviterEmail: inviter.email,
        role: invite.role,
        expiresAt: invite.expiresAt.toISOString(),
      },
    });

    return { resent: true };
  }

  async listInvites(workspaceId: string) {
    return this.invites.listInvites(workspaceId);
  }

  async resolveToken(token: string) {
    const tokenHash = hashToken(token);

    const invite = await this.invites.findInviteWithWorkspaceByTokenHash(tokenHash);

    if (!invite) {
      throw new NotFoundException("Invite not found");
    }

    return {
      workspaceName: invite.workspace.name,
      workspaceAvatar: invite.workspace.avatar,
      email: invite.email,
      role: invite.role,
      status: invite.status,
      expiresAt: invite.expiresAt,
      expired: new Date() > invite.expiresAt,
    };
  }
}
