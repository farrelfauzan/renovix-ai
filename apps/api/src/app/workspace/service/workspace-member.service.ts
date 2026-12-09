import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { TransactionService } from "../../prisma/transaction.service";
import type { UpdateMemberDto } from "../dto/update-member.dto";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { WorkspaceMcpConnectionRepository } from "../../mcp/repository/workspace-mcp-connection.repository";
import { WorkspaceMemberRepository } from "../repository/workspace-member.repository";

@Injectable()
export class WorkspaceMemberService {
  constructor(
    private readonly transactions: TransactionService,
    private readonly workspaceMembers: WorkspaceMemberRepository,
    private readonly quotaService: WorkspaceQuotaService,
    private readonly mcpConnections: WorkspaceMcpConnectionRepository,
  ) {}

  async listMembers(workspaceId: string) {
    return this.workspaceMembers.listActiveMembersInJoinOrder(workspaceId);
  }

  async updateMember(
    workspaceId: string,
    memberId: string,
    dto: UpdateMemberDto,
  ) {
    const member = await this.workspaceMembers.findWorkspaceMember(workspaceId, memberId);

    if (!member) {
      throw new NotFoundException("Member not found");
    }

    if (member.role === "owner") {
      throw new BadRequestException("Cannot modify the workspace owner");
    }

    // Reactivating a removed member adds a member
    const isReactivation = dto.status === "active" && member.status !== "active";
    if (isReactivation) {
      await this.quotaService.requireOwnerCollaboration(workspaceId);
    }

    // RNX-292: a member set to removed loses their MCP switches in this workspace, in the same transaction.
    // RNX-454: a reactivation takes a seat, checked in this transaction before the write.
    return this.transactions.run(async (tx) => {
      if (isReactivation) await this.quotaService.enforceCanAddMember(workspaceId, member.userId, tx);
      const updated = await this.workspaceMembers.updateMember(
        memberId,
        {
          ...(dto.role !== undefined && { role: dto.role }),
          ...(dto.status !== undefined && { status: dto.status }),
        },
        tx,
      );
      if (updated.status !== "active") await this.mcpConnections.deleteMemberConnections(workspaceId, member.userId, tx);
      return updated;
    });
  }

  async removeMember(workspaceId: string, memberId: string) {
    const member = await this.workspaceMembers.findWorkspaceMember(workspaceId, memberId);

    if (!member) {
      throw new NotFoundException("Member not found");
    }

    if (member.role === "owner") {
      throw new BadRequestException("Cannot remove the workspace owner");
    }

    // RNX-292: the removed member's MCP switches in this workspace go in the same transaction.
    return this.transactions.run(async (tx) => {
      const removed = await this.workspaceMembers.updateMember(memberId, { status: "removed" }, tx);
      await this.mcpConnections.deleteMemberConnections(workspaceId, member.userId, tx);
      return removed;
    });
  }
}
