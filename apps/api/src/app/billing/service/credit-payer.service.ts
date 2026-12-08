import { Injectable } from "@nestjs/common";
import { WorkspaceMemberRepository } from "../../workspace/repository/workspace-member.repository";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { CompanyRepository } from "../repository/company.repository";
import type { CreditAccountOwner } from "../types/credit-account-owner";

/**
 * RNX-31 (docs/credits.md section 5, D81): who pays an agent run. Inside a workspace whose owner has a company, the
 * company pool pays when the run is inside the workspace as the run policy sees it (AgentRunPolicyService.findRunScope):
 * the runner is the owner, or an active member of a workspace whose owner's plan allows collaboration
 * (WorkspaceQuotaService.isCollaborationAllowed, D64). Anyone else (an outsider running a public agent), a run without
 * a workspace, and a workspace whose owner has no company pay from the runner's own wallets. Read for every run just
 * before its reservation and in the run pre-checks, never per model call (a run's calls share its one reservation)
 * and never cached (the API runs as several containers).
 */
@Injectable()
export class CreditPayerService {
  constructor(
    private readonly companies: CompanyRepository,
    private readonly workspaceMembers: WorkspaceMemberRepository,
    private readonly quota: WorkspaceQuotaService,
  ) {}

  /** The account owner that pays this runner's run in this workspace: the company pool, or the runner. */
  async resolvePayer(runnerUserId: string, workspaceId?: string): Promise<CreditAccountOwner> {
    const runner = { userId: runnerUserId };
    if (!workspaceId) return runner;
    const company = await this.companies.findWorkspaceOwnerCompany(workspaceId);
    if (!company) return runner;
    if (company.ownerUserId === runnerUserId) return { companyId: company.id };
    return (await this.isCollaborator(workspaceId, runnerUserId)) ? { companyId: company.id } : runner;
  }

  /** An active member (not the owner) of a workspace whose owner's plan allows collaboration, as the run policy reads it. */
  private async isCollaborator(workspaceId: string, userId: string): Promise<boolean> {
    const member = await this.workspaceMembers.findMembership(workspaceId, userId);
    if (member?.status !== "active") return false;
    return this.quota.isCollaborationAllowed(workspaceId);
  }
}
